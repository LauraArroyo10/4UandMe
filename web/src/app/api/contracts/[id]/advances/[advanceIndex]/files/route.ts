import { NextRequest, NextResponse } from 'next/server';
import { deliveryHashForFiles, hasExpectedFileSignature, MAX_PROJECT_FILE_BYTES, PRIVATE_FILES_BUCKET, projectFileFormat, projectFileMimeType, sha256Hex, validateProjectFileDescriptor } from '@/lib/file-validation';
import { authenticateBearer, getServerSupabase, readVerifiedAgreement, type ServerContract } from '@/lib/server/project-files';

export const runtime = 'nodejs';

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string; advanceIndex: string }> }) {
  const user = await authenticateBearer(request.headers.get('authorization'));
  if (!user) return NextResponse.json({ error: 'Inicia sesión de nuevo para subir archivos.' }, { status: 401 });
  const admin = getServerSupabase();
  if (!admin) return NextResponse.json({ error: 'Próximamente: falta configurar SUPABASE_SERVICE_ROLE_KEY solo en el servidor.' }, { status: 503 });
  const { id, advanceIndex: rawIndex } = await params;
  const advanceIndex = Number(rawIndex);
  if (!isUuid(id) || !Number.isInteger(advanceIndex) || advanceIndex < 0 || advanceIndex > 99) {
    return NextResponse.json({ error: 'Contrato o avance inválido.' }, { status: 400 });
  }
  const form = await request.formData();
  const file = form.get('file');
  const kind = form.get('kind');
  const slot = Number(form.get('slot'));
  if (!(file instanceof File) || (kind !== 'preview' && kind !== 'final') || !Number.isInteger(slot)) {
    return NextResponse.json({ error: 'Archivo, tipo o posición inválidos.' }, { status: 400 });
  }
  const { data: contractData, error: contractError } = await admin.from('contracts')
    .select('id, contract_number, freelancer_user_id, client_user_id, freelancer_wallet, client_wallet, mediator_wallet, mint_address, title, description, terms')
    .eq('id', id).maybeSingle();
  if (contractError || !contractData) return NextResponse.json({ error: 'Contrato no disponible.' }, { status: 404 });
  const contract = contractData as ServerContract;
  if (contract.freelancer_user_id !== user.id) return NextResponse.json({ error: 'Solo el freelancer del contrato puede subir archivos.' }, { status: 403 });
  const terms = contract.terms.advances?.[advanceIndex];
  const quantity = Number(terms?.quantity);
  if (!terms || !Number.isInteger(quantity) || quantity < 1 || quantity > 100 || slot < 1 || slot > quantity) {
    return NextResponse.json({ error: 'La cantidad de archivos de este contrato no está soportada.' }, { status: 422 });
  }
  let agreement;
  try {
    agreement = await readVerifiedAgreement(contract);
  } catch {
    return NextResponse.json({ error: 'No se pudo verificar el acuerdo en Devnet.' }, { status: 503 });
  }
  if (!agreement || agreement.state !== 2 || agreement.advances[advanceIndex]?.state !== 0) {
    return NextResponse.json({ error: 'Solo puedes preparar archivos de un avance Pendiente y fondeado en Devnet.' }, { status: 409 });
  }
  const fileError = validateProjectFileDescriptor(file, terms.formats, MAX_PROJECT_FILE_BYTES);
  if (fileError) return NextResponse.json({ error: fileError }, { status: 422 });
  const format = projectFileFormat(file.name, terms.formats);
  const mimeType = projectFileMimeType(file.name, terms.formats, file.type);
  if (!format || !mimeType) return NextResponse.json({ error: 'El formato no está permitido en este contrato.' }, { status: 422 });
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!hasExpectedFileSignature(format, bytes)) return NextResponse.json({ error: 'El contenido no coincide con el formato declarado.' }, { status: 422 });
  const sha256 = await sha256Hex(bytes);
  const extension = file.name.split('.').pop()?.toLowerCase() ?? '';
  const storagePath = `contracts/${contract.id}/advance-${advanceIndex}/${kind}/${crypto.randomUUID()}.${extension}`;

  const { data: previous } = await admin.from('contract_advance_files').select('id, storage_path')
    .eq('contract_id', contract.id).eq('advance_index', advanceIndex).eq('kind', kind).eq('slot', slot).maybeSingle();
  const { error: uploadError } = await admin.storage.from(PRIVATE_FILES_BUCKET).upload(storagePath, bytes, { contentType: mimeType, upsert: false });
  if (uploadError) return NextResponse.json({ error: 'No se pudo guardar el archivo privado.' }, { status: 502 });

  const { data: saved, error: saveError } = await admin.from('contract_advance_files').upsert({
    contract_id: contract.id,
    advance_index: advanceIndex,
    kind,
    slot,
    storage_path: storagePath,
    sha256,
    mime_type: mimeType,
    size_bytes: file.size,
    uploaded_by: user.id,
  }, { onConflict: 'contract_id,advance_index,kind,slot' })
    .select('id, contract_id, advance_index, kind, slot, storage_path, sha256, mime_type, size_bytes, uploaded_by, created_at')
    .single();
  if (saveError || !saved) {
    await admin.storage.from(PRIVATE_FILES_BUCKET).remove([storagePath]);
    const missingSchema = saveError?.code === '42P01' || saveError?.code === 'PGRST205';
    return NextResponse.json({ error: missingSchema ? 'Próximamente: aplica la migración privada de archivos en Supabase.' : 'No se pudo registrar el archivo privado.' }, { status: missingSchema ? 503 : 500 });
  }
  if (previous?.storage_path && previous.storage_path !== storagePath) {
    await admin.storage.from(PRIVATE_FILES_BUCKET).remove([previous.storage_path]);
  }
  return NextResponse.json({ file: saved }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
