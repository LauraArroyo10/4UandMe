'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import type { ProfileRole } from '@/lib/onboarding';
import { supabase } from '@/lib/supabase';

type ContractRow = {
  id: string;
  contract_number: number;
  title: string;
  description: string;
  status: string;
  created_at: string;
  freelancer_wallet: string;
  client_wallet: string | null;
  terms: { totalAmount?: string };
};
type Profile = { role: ProfileRole };

const STATUS_LABELS: Record<string, string> = {
  draft: 'Borrador', invited: 'Invitación enviada', client_claimed: 'Wallet del cliente vinculada',
  wallet_confirmed: 'Listo para publicar', published: 'Publicado en Devnet', accepted: 'Aceptado en Devnet', funded: 'Depósito confirmado en Devnet',
};

export function ContractsDashboard() {
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [contracts, setContracts] = useState<ContractRow[]>([]);
  const [error, setError] = useState('');
  const [sessionExists, setSessionExists] = useState(false);
  const [syncState, setSyncState] = useState<'connecting' | 'live' | 'offline'>('connecting');

  useEffect(() => {
    let active = true;
    let channel: RealtimeChannel | null = null;
    if (!supabase) { setError('Falta configurar Supabase.'); setLoading(false); return () => { active = false; }; }
    const sb = supabase;
    void sb.auth.getSession().then(async ({ data, error: authError }) => {
      if (!active) return;
      if (authError) { setError('No pudimos recuperar tu sesión.'); setLoading(false); return; }
      if (!data.session) { setSessionExists(false); setLoading(false); return; }
      setSessionExists(true);
      const { data: profileData, error: profileError } = await sb.from('profiles').select('role').eq('user_id', data.session.user.id).maybeSingle();
      if (!active) return;
      if (profileError || !profileData) { setError('No pudimos cargar tu perfil. Revisa Supabase y sus políticas RLS.'); setLoading(false); return; }
      setProfile(profileData as Profile);
      const refreshContracts = async () => {
        const { data: rows, error: contractsError } = await sb.from('contracts')
          .select('id, contract_number, title, description, status, created_at, freelancer_wallet, client_wallet, terms')
          .order('created_at', { ascending: false });
        if (!active) return;
        if (contractsError) setError('No se pudo cargar el historial. Revisa que la migración 202611280002_contracts.sql esté aplicada.');
        else setContracts((rows ?? []) as ContractRow[]);
      };
      await refreshContracts();
      setLoading(false);
      channel = sb.channel(`contracts-list-${data.session.user.id}`)
        .on('postgres_changes', { event: '*', schema: 'public', table: 'contracts' }, () => { void refreshContracts(); })
        .subscribe((status) => {
          if (!active) return;
          setSyncState(status === 'SUBSCRIBED' ? 'live' : status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED' ? 'offline' : 'connecting');
          if (status === 'SUBSCRIBED') void refreshContracts();
        });
    });
    return () => { active = false; if (channel) void sb.removeChannel(channel); };
  }, []);

  if (loading) return <div className="auth-card auth-empty">Cargando tus contratos…</div>;
  if (!sessionExists) return <section className="auth-card workspace-card"><h1>Inicia sesión para ver tus contratos</h1><Link className="button button-primary workspace-primary-link" href={`/?returnTo=${encodeURIComponent('/contratos')}`}>Ir al acceso</Link></section>;

  return <section className="auth-card workspace-card">
    <div className="auth-title-row"><div><p className="eyebrow auth-eyebrow">{profile?.role === 'cliente' ? 'ESPACIO DEL CLIENTE' : 'ESPACIO DEL FREELANCER'}</p><h1>Mis contratos</h1></div>{profile?.role === 'freelancer' && <Link className="button button-primary dashboard-create" href="/contrato/nuevo">Crear contrato</Link>}</div>
    <p className="sync-indicator" role="status">{syncState === 'live' ? '● Historial conectado: cambios compartidos en vivo' : syncState === 'connecting' ? 'Conectando historial…' : 'Sin conexión en vivo; actualiza para ver cambios recientes.'}</p>
    {error && <div className="auth-message auth-message-error" role="alert"><p>{error}</p></div>}
    {!error && contracts.length === 0 && <div className="workspace-empty"><p className="field-label">HISTORIAL</p><h2>Aún no tienes contratos</h2><p>{profile?.role === 'freelancer' ? 'Crea un borrador y comparte una invitación secreta con el cliente.' : 'Cuando un freelancer te invite y vincules tu wallet, el contrato aparecerá aquí.'}</p>{profile?.role === 'freelancer' && <Link className="button button-primary workspace-primary-link" href="/contrato/nuevo">Crear el primer borrador</Link>}</div>}
    <div className="contract-list">{contracts.map((item) => <article className="contract-list-item" key={item.id}><div className="contract-list-heading"><div><span className="field-label">CONTRATO #{item.contract_number}</span><h2>{item.title}</h2></div><span className="status-pill">{STATUS_LABELS[item.status] ?? 'Estado pendiente'}</span></div><p>{item.description || 'Sin descripción todavía.'}</p><div className="contract-list-foot"><span>{item.terms?.totalAmount ? `${item.terms.totalAmount} USDC de prueba` : 'Precio pendiente'}</span><Link className="text-button" href={item.status === 'draft' || item.status === 'invited' ? `/contrato/nuevo?draft=${item.id}` : `/contrato/${item.id}`}>{item.status === 'draft' || item.status === 'invited' ? 'Continuar borrador' : 'Abrir contrato'}</Link></div></article>)}</div>
    <Link className="text-button workspace-back" href="/">Volver a mi cuenta</Link>
  </section>;
}
