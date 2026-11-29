'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useState, type Dispatch, type FormEvent, type SetStateAction } from 'react';
import {
  amountToBaseUnits,
  CONTRACT_TEMPLATES,
  DEMO_TERMS,
  resizeAdvances,
  validateContract,
  type ContractTerms,
} from '@/lib/contracts';
import type { ProfileRole } from '@/lib/onboarding';
import { supabase } from '@/lib/supabase';

type Profile = { user_id: string; wallet_address: string; role: ProfileRole };
type Draft = {
  id: string;
  contract_number: number;
  title: string;
  description: string;
  terms: ContractTerms;
  status: string;
};

const STEPS = ['Base', 'Monto y plazos', 'Avances', 'Protecciones', 'Revisión e invitación'];
const FORMATS = ['PDF', 'DOCX', 'PNG', 'JPG', 'MP4', 'MP3', 'ZIP', 'CSV', 'STEP', 'STL', 'OBJ', 'GLB'];
const RETURN_PATH = '/contrato/nuevo';

export function ContractWizard() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [sessionExists, setSessionExists] = useState(false);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [contractNumber, setContractNumber] = useState<number | null>(null);
  const [draftStatus, setDraftStatus] = useState('draft');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [terms, setTerms] = useState<ContractTerms>(DEMO_TERMS);
  const [step, setStep] = useState(0);
  const [expiryHours, setExpiryHours] = useState('72');
  const [inviteUrl, setInviteUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const perAdvance = useMemo(() => {
    const amount = amountToBaseUnits(terms.totalAmount);
    return amount && terms.advanceCount ? formatUnits(amount / BigInt(2) / BigInt(terms.advanceCount)) : '—';
  }, [terms.totalAmount, terms.advanceCount]);

  useEffect(() => {
    let active = true;
    if (!supabase) {
      setError('Falta configurar Supabase antes de guardar contratos.');
      setLoading(false);
      return () => { active = false; };
    }

    const draftFromUrl = new URLSearchParams(window.location.search).get('draft');
    void supabase.auth.getSession().then(async ({ data, error: authError }) => {
      if (!active) return;
      if (authError) setError('No pudimos recuperar tu sesión. Inicia sesión otra vez.');
      const session = data.session;
      setSessionExists(Boolean(session));
      if (!session) {
        setLoading(false);
        return;
      }
      const { data: profileData, error: profileError } = await supabase!
        .from('profiles')
        .select('user_id, wallet_address, role')
        .eq('user_id', session.user.id)
        .maybeSingle();
      if (!active) return;
      if (profileError) setError('No pudimos leer tu perfil en Supabase. Revisa la migración y las políticas RLS.');
      else if (profileData) setProfile(profileData as Profile);
      else setError('Completa tu perfil antes de preparar un contrato.');

      if (draftFromUrl) {
        const { data: draftData, error: draftError } = await supabase!
          .from('contracts')
          .select('id, contract_number, title, description, terms, status')
          .eq('id', draftFromUrl)
          .maybeSingle();
        if (!active) return;
        if (draftError) setError('No se pudo abrir el borrador. Comprueba tu acceso y las políticas RLS.');
        else if (draftData) {
          const draft = draftData as Draft;
          if (draft.status !== 'draft' && draft.status !== 'invited') {
            router.replace(`/contrato/${draft.id}`);
            return;
          }
          setDraftId(draft.id);
          setContractNumber(Number(draft.contract_number));
          setDraftStatus(draft.status);
          if (draft.status === 'invited') setStep(STEPS.length - 1);
          setTitle(draft.title);
          setDescription(draft.description);
          setTerms({ ...DEMO_TERMS, ...(draft.terms as ContractTerms), advances: resizeAdvances((draft.terms as ContractTerms).advances ?? [], (draft.terms as ContractTerms).advanceCount ?? 2) });
        } else setError('No encontramos ese borrador o no tienes permiso para verlo.');
      }
      setLoading(false);
    });
    return () => { active = false; };
  }, [router]);

  function updateTerms(updates: Partial<ContractTerms>) {
    setTerms((current) => {
      const next = { ...current, ...updates };
      if (updates.advanceCount !== undefined) next.advances = resizeAdvances(current.advances, updates.advanceCount);
      return next;
    });
  }

  async function saveDraft(): Promise<string> {
    if (!supabase || !profile) throw new Error('Inicia sesión con un perfil de freelancer para guardar el borrador.');
    if (profile.role !== 'freelancer') throw new Error('Solo un freelancer puede preparar un contrato.');
    const values = {
      title: title.trim() || 'Borrador sin título',
      description: description.trim(),
      terms,
    };
    let savedId = draftId;
    if (draftId) {
      const { error: saveError } = await supabase.from('contracts').update(values).eq('id', draftId);
      if (saveError) throw saveError;
    } else {
      const { data, error: saveError } = await supabase.rpc('create_contract_draft', {
        p_title: values.title,
        p_description: values.description,
        p_terms: values.terms,
      });
      if (saveError) throw saveError;
      const created = Array.isArray(data) ? data[0] : data;
      if (!created?.draft_id) throw new Error('Supabase no devolvió el borrador creado.');
      savedId = created.draft_id;
      setDraftId(created.draft_id);
      setContractNumber(Number(created.contract_number));
      router.replace(`${RETURN_PATH}?draft=${created.draft_id}`);
    }
    setMessage('Borrador guardado en tu espacio privado de Supabase.');
    if (!savedId) throw new Error('No se pudo identificar el borrador.');
    return savedId;
  }

  function currentStepError(): string | null {
    if (step === 0) {
      if (title.trim().length < 3 || title.trim().length > 120) return 'El título debe tener entre 3 y 120 caracteres.';
      if (description.trim().length < 10 || description.trim().length > 4000) return 'La descripción debe tener entre 10 y 4.000 caracteres.';
    }
    if (step === 1) {
      const amount = amountToBaseUnits(terms.totalAmount);
      if (amount === null || amount <= BigInt(0) || amount > BigInt('18446744073709551615') || amount % BigInt(2) !== BigInt(0)) return 'El total debe caber en el programa y dividirse en dos mitades iguales.';
      if (terms.advanceCount < 2 || terms.advanceCount > 100 || terms.advanceCount % 2 !== 0) return 'El número de avances debe ser par, entre 2 y 100.';
      if ((amount / BigInt(2)) % BigInt(terms.advanceCount) !== BigInt(0)) return 'La mitad que se deposita debe poder dividirse en partes iguales.';
      if (!Number.isInteger(Number(terms.reviewWindowSeconds)) || Number(terms.reviewWindowSeconds) <= 0) return 'El plazo de revisión debe ser mayor que cero.';
      if (!Number.isInteger(Number(terms.deliveryDays)) || Number(terms.deliveryDays) <= 0) return 'El plazo de entrega debe ser mayor que cero días.';
    }
    if (step === 2) {
      for (let index = 0; index < terms.advances.length; index += 1) {
        const advance = terms.advances[index];
        if (advance.deliverables.trim().length < 3) return `Describe los entregables del avance ${index + 1}.`;
        if (advance.acceptanceCriteria.trim().length < 3) return `Escribe los criterios de aceptación del avance ${index + 1}.`;
        if (!Number.isInteger(Number(advance.quantity)) || Number(advance.quantity) < 1) return `Indica una cantidad válida para el avance ${index + 1}.`;
        if (!advance.formats.length) return `Elige al menos un formato para el avance ${index + 1}.`;
        if (!Number.isInteger(Number(advance.dueDays)) || Number(advance.dueDays) < 1) return `Indica la fecha límite del avance ${index + 1} en días.`;
      }
    }
    if (step === 3) {
      if (!Number.isInteger(Number(terms.includedChanges)) || Number(terms.includedChanges) < 0) return 'Indica cuántos cambios se incluyen.';
      if (!terms.licenseTerms.trim() || !terms.noResponseConsequence.trim() || !terms.noDeliveryConsequence.trim()) return 'Completa las licencias y consecuencias, o indica que quedan pendientes de revisión.';
    }
    return null;
  }

  async function continueStep(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setMessage('');
    const validationError = currentStepError();
    if (validationError) { setError(validationError); return; }
    setBusy(true);
    try {
      await saveDraft();
      if (step < STEPS.length - 1) setStep((current) => current + 1);
    } catch (saveError) {
      setError(readableSaveError(saveError));
    } finally { setBusy(false); }
  }

  async function makeInvite() {
    setError('');
    setMessage('');
    const validationError = validateContract(title, description, terms);
    if (validationError) { setError(validationError); return; }
    setBusy(true);
    try {
      const savedId = await saveDraft();
      const expiresAt = new Date(Date.now() + Number(expiryHours) * 60 * 60 * 1000).toISOString();
      const { data: token, error: inviteError } = await supabase!.rpc('create_contract_invite', {
        p_contract_id: savedId,
        p_expires_at: expiresAt,
      });
      if (inviteError) throw inviteError;
      if (typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) throw new Error('Supabase no devolvió un token de invitación válido.');
      const link = `${window.location.origin}/invitacion#${token}`;
      setInviteUrl(link);
      setDraftStatus('invited');
      setMessage('Invitación creada. El enlace secreto solo se muestra ahora; cópialo y envíalo al cliente.');
    } catch (inviteError) {
      setError(readableSaveError(inviteError));
    } finally { setBusy(false); }
  }

  async function copyInvite() {
    try { await navigator.clipboard.writeText(inviteUrl); setMessage('Enlace copiado.'); }
    catch { setMessage('No se pudo copiar automáticamente. Selecciona y copia el enlace mostrado.'); }
  }

  if (loading) return <div className="auth-card auth-empty">Cargando el borrador…</div>;
  if (!sessionExists) return <section className="auth-card workspace-card"><h1>Inicia sesión para crear un contrato</h1><p className="workspace-copy">Al entrar volverás directamente a este formulario.</p><Link className="button button-primary workspace-primary-link" href={`/?returnTo=${encodeURIComponent(RETURN_PATH)}`}>Ir al acceso</Link></section>;
  if (profile && profile.role !== 'freelancer') return <section className="auth-card workspace-card"><h1>Espacio del freelancer</h1><p className="workspace-copy">Tu perfil es de cliente. Solo un freelancer puede crear y compartir un contrato.</p><Link className="text-button workspace-back" href="/contratos">Ir a mis contratos</Link></section>;

  return (
    <section className="auth-card workspace-card contract-wizard">
      <div className="auth-title-row"><div><p className="eyebrow auth-eyebrow">NUEVO ACUERDO</p><h1>{contractNumber ? `Contrato #${contractNumber}` : 'Crear contrato'}</h1></div><span className="auth-badge">Paso {step + 1} de {STEPS.length}</span></div>
      <div className="wizard-progress" aria-label={`Paso ${step + 1} de ${STEPS.length}`}><span style={{ width: `${((step + 1) / STEPS.length) * 100}%` }} /></div>
      <p className="wizard-step-name">{STEPS[step]}</p>

      {step === 0 && <div className="wizard-fields">
        <label className="field"><span className="field-label">PLANTILLA</span><select value={terms.template} onChange={(event) => {
          const template = CONTRACT_TEMPLATES[event.target.value];
          updateTerms({ template: event.target.value, advances: terms.advances.map((advance, index) => ({ ...advance, deliverables: template?.advances[index] ?? advance.deliverables })) });
        }}>{Object.entries(CONTRACT_TEMPLATES).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}</select></label>
        <label className="field"><span className="field-label">TÍTULO</span><input maxLength={120} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="Ej. Diseño de identidad visual" /></label>
        <label className="field"><span className="field-label">DESCRIPCIÓN</span><textarea maxLength={4000} rows={5} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Describe el trabajo, el objetivo y lo que queda fuera del acuerdo." /></label>
      </div>}

      {step === 1 && <div className="wizard-fields">
        <label className="field"><span className="field-label">PRECIO TOTAL · TOKEN DE PRUEBA</span><div className="amount-input"><input inputMode="decimal" value={terms.totalAmount} onChange={(event) => updateTerms({ totalAmount: event.target.value })} /><span>USDC de prueba</span></div><span className="field-hint">Hasta 6 decimales. La demo usa 100.</span></label>
        <div className="notice"><strong>Un tramo en Devnet</strong><p>El programa actual deposita el 50% del total en custodia. No permite configurar un segundo tramo; esa limitación se muestra en este acuerdo.</p></div>
        <label className="field"><span className="field-label">NÚMERO DE AVANCES</span><input type="number" min={2} max={100} step={2} value={terms.advanceCount} onChange={(event) => updateTerms({ advanceCount: Number(event.target.value) })} /><span className="field-hint">Número par, entre 2 y 100, con la mitad fondeada repartida por igual.</span></label>
        <div className="terms-card"><div className="terms-row"><span>Depósito inicial (50%)</span><strong>{formatHalf(terms.totalAmount)} USDC</strong></div><div className="terms-row"><span>Por avance aprobado</span><strong>{perAdvance} USDC</strong></div></div>
        <label className="field"><span className="field-label">PLAZO DE ENTREGA TOTAL</span><div className="amount-input"><input type="number" min={1} step={1} value={terms.deliveryDays} onChange={(event) => updateTerms({ deliveryDays: event.target.value })} /><span>días</span></div><span className="field-hint">Condición del contrato; no la hace cumplir el programa actual.</span></label>
        <label className="field"><span className="field-label">PLAZO DE REVISIÓN</span><div className="amount-input"><input type="number" min={1} step={1} value={terms.reviewWindowSeconds} onChange={(event) => updateTerms({ reviewWindowSeconds: event.target.value })} /><span>segundos</span></div><span className="field-hint">La demo usa 60 segundos. Se aplica a cada entrega según el reloj de Solana.</span></label>
      </div>}

      {step === 2 && <div className="wizard-fields">{terms.advances.map((advance, index) => <fieldset className="advance-editor" key={index}><legend>Avance {index + 1} · {perAdvance} USDC</legend>
        <label className="field"><span className="field-label">ENTREGABLES</span><textarea rows={2} value={advance.deliverables} onChange={(event) => updateAdvance(terms, setTerms, index, { deliverables: event.target.value })} placeholder="Qué recibirá el cliente" /></label>
        <label className="field"><span className="field-label">CRITERIOS DE ACEPTACIÓN</span><textarea rows={2} value={advance.acceptanceCriteria} onChange={(event) => updateAdvance(terms, setTerms, index, { acceptanceCriteria: event.target.value })} placeholder="Cómo se determina que está completo" /></label>
        <div className="form-grid"><label className="field"><span className="field-label">CANTIDAD</span><input type="number" min={1} step={1} value={advance.quantity} onChange={(event) => updateAdvance(terms, setTerms, index, { quantity: event.target.value })} /></label><label className="field"><span className="field-label">PLAZO DESDE EL INICIO</span><div className="amount-input"><input type="number" min={1} step={1} value={advance.dueDays} onChange={(event) => updateAdvance(terms, setTerms, index, { dueDays: event.target.value })} /><span>días</span></div></label></div>
        <span className="field-label">FORMATOS ACEPTADOS</span><div className="format-checks">{FORMATS.map((format) => <label key={format}><input type="checkbox" checked={advance.formats.includes(format)} onChange={() => updateAdvance(terms, setTerms, index, { formats: advance.formats.includes(format) ? advance.formats.filter((item) => item !== format) : [...advance.formats, format] })} /> {format}</label>)}</div>
      </fieldset>)}</div>}

      {step === 3 && <div className="wizard-fields">
        <label className="field"><span className="field-label">CAMBIOS INCLUIDOS</span><input type="number" min={0} step={1} value={terms.includedChanges} onChange={(event) => updateTerms({ includedChanges: event.target.value })} /></label>
        <label className="field"><span className="field-label">LICENCIAS Y DERECHOS DE AUTOR</span><textarea rows={4} value={terms.licenseTerms} onChange={(event) => updateTerms({ licenseTerms: event.target.value })} /><span className="field-hint">El texto legal está pendiente de revisión por abogado.</span></label>
        <label className="field"><span className="field-label">SI EL CLIENTE NO RESPONDE</span><textarea rows={3} value={terms.noResponseConsequence} onChange={(event) => updateTerms({ noResponseConsequence: event.target.value })} /></label>
        <label className="field"><span className="field-label">SI EL FREELANCER NO ENTREGA</span><textarea rows={3} value={terms.noDeliveryConsequence} onChange={(event) => updateTerms({ noDeliveryConsequence: event.target.value })} /></label>
      </div>}

      {step === 4 && <div className="wizard-fields">
        <div className="terms-card contract-preview"><p className="eyebrow">VISTA PREVIA · CONTRATO #{contractNumber ?? 'se asigna al guardar'}</p><h2>{title || 'Contrato sin título'}</h2><p>{description || 'Agrega la descripción del trabajo.'}</p><div className="terms-row"><span>Total del servicio</span><strong>{terms.totalAmount} USDC de prueba</strong></div><div className="terms-row"><span>Depósito en custodia</span><strong>{formatHalf(terms.totalAmount)} USDC · 1 tramo</strong></div><div className="terms-row"><span>Avances</span><strong>{terms.advanceCount} · {perAdvance} USDC cada uno</strong></div><div className="terms-row"><span>Revisión</span><strong>{terms.reviewWindowSeconds} segundos</strong></div>{terms.advances.map((advance, index) => <div className="preview-advance" key={index}><strong>Avance {index + 1}: {advance.deliverables || 'Sin entregables definidos'}</strong><p>{advance.acceptanceCriteria || 'Sin criterios definidos'}</p><span>{advance.quantity} entrega(s) · {advance.formats.join(', ') || 'Sin formatos'}</span></div>)}<p className="legal-pending">{terms.licenseTerms}</p><p>Si no hay respuesta: {terms.noResponseConsequence}</p><p>Si no se entrega: {terms.noDeliveryConsequence}</p></div>
        <label className="field"><span className="field-label">VENCIMIENTO DE LA INVITACIÓN</span><select value={expiryHours} onChange={(event) => setExpiryHours(event.target.value)}><option value="24">24 horas</option><option value="72">3 días</option><option value="168">7 días</option></select></label>
        <div className="notice"><strong>Este botón solo crea una invitación</strong><p>“Crear enlace de invitación” guarda el borrador y genera un enlace privado; todavía no publica nada en Solana. El cliente inicia sesión y vincula su wallet. Después confirmas esa dirección. Al reclamar la invitación, el contenido queda bloqueado. La publicación en Devnet sigue deshabilitada hasta verificar el binario y el cliente con contract_hash. Los datos personales no se incluyen en la cadena.</p></div>
        {inviteUrl && <div className="invite-panel"><label className="field"><span className="field-label">ENLACE SECRETO · SOLO SE MUESTRA UNA VEZ</span><input readOnly value={inviteUrl} onFocus={(event) => event.currentTarget.select()} /></label><button className="button button-secondary" type="button" onClick={() => void copyInvite()}>Copiar enlace</button><p>Si pierdes el enlace, genera uno nuevo; el anterior quedará revocado.</p></div>}
      </div>}

      {error && <div className="auth-message auth-message-error" role="alert"><p>{error}</p></div>}
      {message && <div className="auth-message" role="status"><p>{message}</p></div>}
      {profile && profile.role === 'freelancer' && <div className="wizard-footer">
        <button className="button button-secondary" type="button" disabled={busy} onClick={() => { setBusy(true); setError(''); void saveDraft().catch((saveError) => setError(readableSaveError(saveError))).finally(() => setBusy(false)); }}>{busy ? 'Guardando…' : 'Guardar borrador'}</button>
        {step > 0 && <button className="button button-secondary" type="button" disabled={busy} onClick={() => setStep((current) => current - 1)}>Atrás</button>}
        {step < STEPS.length - 1 ? <button className="button button-primary" type="submit" form="contract-wizard-form" disabled={busy}>{busy ? 'Guardando…' : 'Guardar y continuar'}</button> : <><button className="button button-primary" type="button" disabled={busy || Boolean(inviteUrl)} onClick={() => void makeInvite()}>{busy ? 'Creando…' : inviteUrl ? 'Invitación lista' : draftStatus === 'invited' ? 'Generar nuevo enlace' : 'Crear enlace de invitación'}</button><button className="button button-secondary" type="button" disabled title="Requiere una versión verificada del programa en Devnet">Publicar en Solana · Próximamente</button></>}
      </div>}
      {step < STEPS.length - 1 && <form id="contract-wizard-form" onSubmit={(event) => void continueStep(event)} />}
      <Link className="text-button workspace-back" href="/contratos">Volver a mis contratos</Link>
    </section>
  );
}

function updateAdvance(terms: ContractTerms, setTerms: Dispatch<SetStateAction<ContractTerms>>, index: number, updates: Partial<ContractTerms['advances'][number]>) {
  const advances = terms.advances.map((advance, itemIndex) => itemIndex === index ? { ...advance, ...updates } : advance);
  setTerms({ ...terms, advances });
}

function formatHalf(value: string): string {
  const amount = amountToBaseUnits(value);
  return amount === null ? '—' : formatUnits(amount / BigInt(2));
}

function formatUnits(amount: bigint): string {
  const whole = amount / BigInt(1_000_000);
  const fraction = (amount % BigInt(1_000_000)).toString().padStart(6, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

function readableSaveError(error: unknown): string {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  if (message.includes('row-level security') || message.includes('42501')) return 'Supabase bloqueó este cambio. Verifica que la migración de contratos esté aplicada y que tu perfil sea freelancer.';
  if (message.includes('invalid or expired') || message.includes('already been used')) return 'La invitación ya se usó, venció o fue reemplazada. Genera un enlace nuevo.';
  if (message.includes('network') || message.includes('fetch')) return 'No se pudo conectar con Supabase. Comprueba internet y vuelve a intentar.';
  return 'No se pudo guardar. Comprueba Supabase y vuelve a intentarlo.';
}
