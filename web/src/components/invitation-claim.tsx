'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import type { ProfileRole } from '@/lib/onboarding';
import { supabase } from '@/lib/supabase';

type Profile = { role: ProfileRole; wallet_address: string };

export function InvitationClaim() {
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [token, setToken] = useState('');
  const [profile, setProfile] = useState<Profile | null>(null);
  const [sessionExists, setSessionExists] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    const linkToken = window.location.hash.startsWith('#') ? window.location.hash.slice(1) : '';
    const storedToken = linkToken || window.sessionStorage.getItem('4ume-invitation-token') || '';
    if (/^[0-9a-f]{64}$/.test(storedToken)) {
      setToken(storedToken);
      window.sessionStorage.setItem('4ume-invitation-token', storedToken);
      if (linkToken) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
    }
    if (!supabase) { setError('Falta configurar Supabase.'); setLoading(false); return () => { active = false; }; }
    void supabase.auth.getSession().then(async ({ data, error: authError }) => {
      if (!active) return;
      if (authError) setError('No pudimos recuperar tu sesión.');
      if (data.session) {
        setSessionExists(true);
        const { data: row, error: profileError } = await supabase!.from('profiles').select('role, wallet_address').eq('user_id', data.session.user.id).maybeSingle();
        if (!active) return;
        if (profileError) setError('No se pudo leer tu perfil. Revisa las políticas RLS de profiles.');
        else if (row) setProfile(row as Profile);
        else setError('Completa tu perfil antes de aceptar una invitación.');
      }
      setLoading(false);
    });
    return () => { active = false; };
  }, []);

  async function claim() {
    if (!supabase || !profile || profile.role !== 'cliente' || !token) return;
    setBusy(true); setError('');
    const { data, error: claimError } = await supabase.rpc('claim_contract_invite', { p_token: token });
    if (claimError) {
      const detail = claimError.message.toLowerCase();
      setError(detail.includes('invalid or expired') || detail.includes('already been used')
        ? 'Este enlace venció, se revocó o ya fue utilizado por otra cuenta.'
        : detail.includes('client profile')
          ? 'La invitación solo se puede vincular a una cuenta con rol de cliente.'
          : 'No pudimos vincular la invitación. Comprueba que la migración esté aplicada e inténtalo otra vez.');
      setBusy(false);
      return;
    }
    const id = typeof data === 'string' ? data : Array.isArray(data) ? data[0] : null;
    if (!id) { setError('Supabase no devolvió el contrato vinculado.'); setBusy(false); return; }
    window.sessionStorage.removeItem('4ume-invitation-token');
    router.replace(`/contrato/${id}`);
  }

  if (loading) return <div className="auth-card auth-empty">Comprobando la invitación…</div>;
  return <section className="auth-card workspace-card"><div className="auth-title-row"><div><p className="eyebrow auth-eyebrow">INVITACIÓN PRIVADA</p><h1>Revisar un contrato</h1></div><span className="auth-badge">Solana Devnet</span></div>
    {!token ? <div className="auth-message auth-message-error" role="alert"><p>Este enlace no contiene el código de invitación. Ábrelo directamente desde el enlace original.</p></div> : !sessionExists ? <><p className="workspace-copy">Inicia sesión o crea tu perfil de cliente. Después volverás aquí para vincular la wallet de esta cuenta al contrato.</p><Link className="button button-primary workspace-primary-link" href={`/?returnTo=${encodeURIComponent('/invitacion')}`}>Entrar para continuar</Link></> : profile?.role !== 'cliente' ? <div className="auth-message auth-message-error" role="alert"><p>Esta invitación se vincula a un perfil de cliente. Tu cuenta actual tiene otro rol.</p><Link href="/">Volver a mi cuenta</Link></div> : <><div className="wallet-confirmation"><span className="field-label">WALLET QUE QUEDARÁ VINCULADA</span><code>{profile.wallet_address}</code></div><p className="workspace-copy">El enlace es privado, vence y solo se puede reclamar una vez. El cliente y el freelancer podrán ver el contrato después de vincularlo.</p><button className="button button-primary workspace-primary-link" disabled={busy} onClick={() => void claim()}>{busy ? 'Vinculando…' : 'Vincular wallet y continuar'}</button></>}
    {error && <div className="auth-message auth-message-error" role="alert"><p>{error}</p></div>}
    <Link className="text-button workspace-back" href="/">Volver al acceso</Link>
  </section>;
}
