'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { contractHashHex, type ContractTerms } from '@/lib/contracts';
import type { ProfileRole } from '@/lib/onboarding';
import { supabase } from '@/lib/supabase';

type ContractRow = {
  id: string;
  contract_number: number | string;
  freelancer_user_id: string;
  client_user_id: string | null;
  freelancer_wallet: string;
  client_wallet: string | null;
  mediator_wallet: string;
  mint_address: string;
  title: string;
  description: string;
  terms: ContractTerms;
  status: string;
  wallet_confirmed_at: string | null;
};
type Profile = { user_id: string; role: ProfileRole };

const STATUS: Record<string, string> = {
  draft: 'Borrador', invited: 'Invitación enviada', client_claimed: 'Wallet del cliente vinculada',
  wallet_confirmed: 'Wallet confirmada · listo para publicar', published: 'Publicado en Devnet',
  accepted: 'Aceptado en Devnet', funded: 'Depósito confirmado en Devnet',
};

export function ProjectContract({ id }: { id: string }) {
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [contract, setContract] = useState<ContractRow | null>(null);
  const [hash, setHash] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [chainReason, setChainReason] = useState('checking');
  const [syncState, setSyncState] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    let channel: RealtimeChannel | null = null;
    if (!supabase) { setError('Falta configurar Supabase.'); setLoading(false); return () => { active = false; }; }
    const sb = supabase;
    void sb.auth.getSession().then(async ({ data, error: authError }) => {
      if (!active) return;
      if (authError) { setError('No pudimos recuperar tu sesión.'); setLoading(false); return; }
      if (!data.session) { setLoading(false); return; }
      const [{ data: profileData, error: profileError }, { data: contractData, error: contractError }] = await Promise.all([
        sb.from('profiles').select('user_id, role').eq('user_id', data.session.user.id).maybeSingle(),
        sb.from('contracts').select('id, contract_number, freelancer_user_id, client_user_id, freelancer_wallet, client_wallet, mediator_wallet, mint_address, title, description, terms, status, wallet_confirmed_at').eq('id', id).maybeSingle(),
      ]);
      if (!active) return;
      if (profileError || !profileData) setError('No pudimos cargar tu perfil.');
      else setProfile(profileData as Profile);
      if (contractError || !contractData) setError('El contrato no existe o tu cuenta no tiene permiso para verlo.');
      else setContract(contractData as ContractRow);
      setLoading(false);
      channel = sb.channel(`contract-${id}-${data.session.user.id}`)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'contracts', filter: `id=eq.${id}` }, () => {
          void sb.from('contracts').select('id, contract_number, freelancer_user_id, client_user_id, freelancer_wallet, client_wallet, mediator_wallet, mint_address, title, description, terms, status, wallet_confirmed_at').eq('id', id).maybeSingle()
            .then(({ data: refreshed }) => { if (active && refreshed) setContract(refreshed as ContractRow); });
        })
        .subscribe((status) => {
          if (!active) return;
          setSyncState(status === 'SUBSCRIBED' ? 'live' : status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED' ? 'offline' : 'connecting');
        });
    });
    return () => { active = false; if (channel) void sb.removeChannel(channel); };
  }, [id]);

  useEffect(() => {
    if (!contract?.client_wallet) { setHash(''); return; }
    let active = true;
    void contractHashHex({
      contractNumber: contract.contract_number,
      freelancerWallet: contract.freelancer_wallet,
      clientWallet: contract.client_wallet,
      mediatorWallet: contract.mediator_wallet,
      mintAddress: contract.mint_address,
      title: contract.title,
      description: contract.description,
      terms: contract.terms,
    }).then((value) => { if (active) setHash(value); });
    return () => { active = false; };
  }, [contract]);

  useEffect(() => {
    if (!contract || !['wallet_confirmed', 'published', 'accepted', 'funded'].includes(contract.status)) return;
    let active = true;
    void fetch('/api/devnet-program-status', { cache: 'no-store' })
      .then((response) => response.json())
      .then((result: { ready?: boolean; reason?: string }) => { if (active) setChainReason(result.ready ? 'verified' : result.reason ?? 'rpc_unavailable'); })
      .catch(() => { if (active) setChainReason('rpc_unavailable'); });
    return () => { active = false; };
  }, [contract?.id, contract?.status]);

  async function confirmWallet() {
    if (!supabase || !contract) return;
    setConfirming(true); setError('');
    const { error: confirmError } = await supabase.rpc('confirm_contract_client_wallet', { p_contract_id: contract.id });
    if (confirmError) setError('No se pudo confirmar la wallet. Actualiza la migración y vuelve a intentar.');
    else setContract({ ...contract, status: 'wallet_confirmed', wallet_confirmed_at: new Date().toISOString() });
    setConfirming(false);
  }

  if (loading) return <div className="auth-card auth-empty">Cargando el contrato…</div>;
  if (!contract) return <section className="auth-card workspace-card"><h1>Contrato no disponible</h1>{error && <div className="auth-message auth-message-error" role="alert"><p>{error}</p></div>}<Link className="button button-secondary workspace-primary-link" href="/contratos">Volver al historial</Link></section>;

  const isFreelancer = profile?.user_id === contract.freelancer_user_id;
  const isClient = profile?.user_id === contract.client_user_id;
  const total = contract.terms?.totalAmount ?? '—';
  const deposited = Number(total) / 2;
  const advanceAmount = contract.terms?.advanceCount ? deposited / contract.terms.advanceCount : 0;

  return <section className="auth-card workspace-card project-contract">
    <div className="project-sticky-summary"><div className="auth-title-row"><div><p className="eyebrow auth-eyebrow">CONTRATO #{contract.contract_number}</p><h1>{contract.title}</h1></div><span className="status-pill">{STATUS[contract.status] ?? 'Pendiente'}</span></div><p className="sync-indicator" role="status">{syncState === 'live' ? '● Conectado: los cambios se comparten en vivo' : syncState === 'connecting' ? 'Conectando con la otra parte…' : 'Sin conexión en vivo; actualiza para ver cambios recientes.'}</p><p className="next-action">{isFreelancer ? (contract.status === 'client_claimed' ? 'Te toca confirmar la wallet del cliente.' : 'Revisa el acuerdo y comparte el enlace con el cliente.') : 'Revisa el contrato. Aceptación y depósito se habilitarán cuando la versión correcta esté desplegada.'}</p><div className="money-summary"><div><span>Precio total</span><strong>{total} USDC prueba</strong></div><div><span>Custodia prevista</span><strong>{contract.status === 'funded' ? `${deposited} USDC` : 'Sin depósito confirmado'}</strong></div><div><span>Aprobado / retirado</span><strong>No disponible</strong></div><div><span>Pendiente</span><strong>{contract.status === 'funded' ? `${deposited} USDC` : 'Sin publicar'}</strong></div></div></div>

    {error && <div className="auth-message auth-message-error" role="alert"><p>{error}</p></div>}
    <details className="contract-document" open><summary>Texto del contrato</summary><div><p>{contract.description}</p><div className="terms-row"><span>Depósito previsto</span><strong>{deposited} USDC de prueba · 1 tramo</strong></div><div className="terms-row"><span>Avances</span><strong>{contract.terms.advanceCount} · {advanceAmount} USDC cada uno</strong></div><div className="terms-row"><span>Plazo de revisión</span><strong>{contract.terms.reviewWindowSeconds} segundos</strong></div><div className="terms-row"><span>Entrega total</span><strong>{contract.terms.deliveryDays} días (condición del contrato)</strong></div>{contract.terms.advances?.map((advance, index) => <article className="preview-advance" key={index}><h2>Avance {index + 1}</h2><p><strong>Entregables:</strong> {advance.deliverables}</p><p><strong>Criterios:</strong> {advance.acceptanceCriteria}</p><p><strong>Cantidad y formato:</strong> {advance.quantity} · {advance.formats.join(', ')}</p><p><strong>Plazo:</strong> {advance.dueDays} días desde el inicio</p></article>)}<p><strong>Cambios incluidos:</strong> {contract.terms.includedChanges}</p><p><strong>Licencias:</strong> {contract.terms.licenseTerms}</p><p><strong>Si el cliente no responde:</strong> {contract.terms.noResponseConsequence}</p><p><strong>Si no se entrega:</strong> {contract.terms.noDeliveryConsequence}</p></div></details>

    <section className="wallets-panel"><h2>Partes del acuerdo</h2><div><span className="field-label">FREELANCER</span><code>{contract.freelancer_wallet}</code></div><div><span className="field-label">CLIENTE</span><code>{contract.client_wallet ?? 'Todavía no vinculada'}</code></div><div><span className="field-label">MEDIADOR ASIGNADO</span><code>{contract.mediator_wallet}</code></div></section>

    {isFreelancer && contract.status === 'client_claimed' && <div className="notice"><strong>Confirma la wallet del cliente</strong><p>La invitación vinculó esta cuenta: {contract.client_wallet}. Confirma que es el cliente previsto; después los términos quedarán listos para publicar con su hash.</p><button className="button button-primary" disabled={confirming} onClick={() => void confirmWallet()}>{confirming ? 'Guardando confirmación…' : 'Confirmar wallet del cliente'}</button></div>}
    {contract.status === 'wallet_confirmed' && <div className="hash-panel"><span className="field-label">SHA-256 DEL CONTRATO</span><code>{hash || 'Calculando…'}</code><p>Este hash se calcula con el contenido y las wallets vinculadas. Todavía no está registrado en Solana.</p></div>}

    {isFreelancer && contract.status === 'wallet_confirmed' && <ChainComingSoon label="Publicar acuerdo en Solana Devnet" reason={chainReason} />}
    {isClient && contract.status === 'wallet_confirmed' && <div className="notice"><strong>El freelancer confirmó tu wallet</strong><p>Revisa el contrato y su hash calculado. La publicación y las acciones de dinero siguen deshabilitadas hasta verificar el programa desplegado.</p></div>}
    {isClient && ['wallet_confirmed', 'published'].includes(contract.status) && <><ChainComingSoon label="Aceptar acuerdo" reason={chainReason} /><ChainComingSoon label="Depositar el primer 50%" reason={chainReason} /></>}
    {contract.status === 'funded' && <div className="auth-message"><p>El saldo y las instrucciones financieras se mostrarán tras leer la cuenta de acuerdo en Devnet.</p></div>}
    {!isFreelancer && !isClient && <div className="auth-message auth-message-error" role="alert"><p>Tu perfil no aparece como una de las partes de este contrato.</p></div>}
    <Link className="text-button workspace-back" href="/contratos">Volver a mis contratos</Link>
  </section>;
}

function ChainComingSoon({ label, reason }: { label: string; reason: string }) {
  const detail = reason === 'binary_mismatch'
    ? 'El binario activo en Devnet no coincide con el binario verificado para esta versión.'
    : reason === 'missing_expected_hash'
      ? 'Falta configurar DEVNET_PROGRAM_SHA256 con el hash del binario exacto que se desplegó.'
      : reason === 'verified'
        ? 'El binario coincide; falta completar el envío y la verificación de esta operación.'
        : reason === 'checking'
          ? 'Comprobando la versión desplegada de 4U&Me…'
          : 'No se pudo verificar la versión del programa en Devnet.';
  return <div className="chain-coming-soon"><div><strong>{label}</strong><span>{detail}</span></div><button className="button button-secondary" type="button" disabled>Próximamente</button></div>;
}
