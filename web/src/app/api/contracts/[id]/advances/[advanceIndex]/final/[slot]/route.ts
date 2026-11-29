import { NextRequest, NextResponse } from 'next/server';
import { deliveryHashForFiles, PRIVATE_FILES_BUCKET, sha256Hex } from '@/lib/file-validation';
import { authenticateBearer, getServerSupabase, readVerifiedAgreement, type ServerContract } from '@/lib/server/project-files';

export const runtime = 'nodejs';

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string; advanceIndex: string; slot: string }> }) {
  const user = await authenticateBearer(request.headers.get('authorization'));
  if (!user) return NextResponse.json({ error: 'Inicia sesión de nuevo para descargar.' }, { status: 401 });
  const admin = getServerSupabase();
  if (!admin) return NextResponse.json({ error: 'Próximamente: falta configurar el acceso privado del servidor.' }, { status: 503 });
  const { id, advanceIndex: rawIndex, slot: rawSlot } = await params;
  const advanceIndex = Number(rawIndex);
  const slot = Number(rawSlot);
  if (!isUuid(id) || !Number.isInteger(advanceIndex) || advanceIndex < 0 || advanceIndex > 99 || !Number.isInteger(slot) || slot < 1 || slot > 100) {
    return NextResponse.json({ error: 'Contrato, avance o archivo inválido.' }, { status: 400 });
  }
  const { data: contractData, error: contractError } = await admin.from('contracts')
    .select('id, contract_number, freelancer_user_id, client_user_id, freelancer_wallet, client_wallet, mediator_wallet, mint_address, title, description, terms')
    .eq('id', id).maybeSingle();
  if (contractError || !contractData) return NextResponse.json({ error: 'Contrato no disponible.' }, { status: 404 });
  const contract = contractData as ServerContract;
  if (!contract.client_user_id || contract.client_user_id !== user.id) return NextResponse.json({ error: 'Solo el cliente de este contrato puede descargar el archivo final.' }, { status: 403 });
  const terms = contract.terms.advances?.[advanceIndex];
  const quantity = Number(terms?.quantity);
  if (!terms || !Number.isInteger(quantity) || quantity < 1 || quantity > 100 || slot > quantity) {
    return NextResponse.json({ error: 'El archivo solicitado no existe en este contrato.' }, { status: 404 });
  }

  let agreement;
  try {
    agreement = await readVerifiedAgreement(contract);
  } catch {
    return NextResponse.json({ error: 'No se pudo leer el acuerdo en Devnet; el archivo sigue bloqueado.' }, { status: 503 });
  }
  if (!agreement || agreement.advances[advanceIndex]?.state !== 2) {
    return NextResponse.json({ error: 'El avance no está Aprobado en Devnet; el archivo final sigue bloqueado.' }, { status: 403 });
  }

  const { data: files, error: filesError } = await admin.from('contract_advance_files')
    .select('slot, storage_path, sha256, mime_type, size_bytes')
    .eq('contract_id', contract.id).eq('advance_index', advanceIndex).eq('kind', 'final').order('slot');
  if (filesError || !files || files.length !== quantity || files.some((file, index) => file.slot !== index + 1)) {
    return NextResponse.json({ error: 'Los archivos finales del avance están incompletos.' }, { status: 409 });
  }
  let registeredHash: string;
  try {
    registeredHash = await deliveryHashForFiles(files.map((file) => ({ slot: file.slot, sha256: file.sha256 })), quantity);
  } catch {
    return NextResponse.json({ error: 'No se pudo validar la huella de los archivos finales.' }, { status: 409 });
  }
  const onChainHash = Array.from(agreement.advances[advanceIndex].deliveryHash, (byte) => byte.toString(16).padStart(2, '0')).join('');
  if (registeredHash !== onChainHash) return NextResponse.json({ error: 'La huella del paquete final no coincide con la registrada en Devnet.' }, { status: 409 });
  const requested = files.find((file) => file.slot === slot);
  if (!requested) return NextResponse.json({ error: 'Archivo final no encontrado.' }, { status: 404 });

  const { data: downloaded, error: storageError } = await admin.storage.from(PRIVATE_FILES_BUCKET).download(requested.storage_path);
  if (storageError || !downloaded) return NextResponse.json({ error: 'No se pudo leer el archivo final privado.' }, { status: 502 });
  const actualHash = await sha256Hex(new Uint8Array(await downloaded.arrayBuffer()));
  if (actualHash !== requested.sha256) return NextResponse.json({ error: 'El contenido del archivo final no coincide con su SHA-256 registrado.' }, { status: 409 });
  const { data: signed, error: signError } = await admin.storage.from(PRIVATE_FILES_BUCKET).createSignedUrl(requested.storage_path, 60, { download: true });
  if (signError || !signed) return NextResponse.json({ error: 'No se pudo emitir el enlace temporal de descarga.' }, { status: 502 });
  return NextResponse.json({ signedUrl: signed.signedUrl, expiresInSeconds: 60, sha256: requested.sha256 }, { headers: { 'Cache-Control': 'no-store' } });
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}
