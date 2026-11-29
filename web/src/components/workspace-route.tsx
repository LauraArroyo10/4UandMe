'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import type { Session } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';
import type { ProfileRole } from '@/lib/onboarding';

type Profile = {
  wallet_address: string;
  full_name: string;
  role: ProfileRole;
};

export function WorkspaceRoute({ section }: { section: 'history' | 'create' }) {
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      setError('Falta configurar Supabase para abrir este espacio.');
      return;
    }

    let active = true;
    void supabase.auth.getSession().then(({ data, error: sessionError }) => {
      if (!active) return;
      if (sessionError) setError('No pudimos recuperar tu sesión. Vuelve a iniciar sesión.');
      else if (!data.session) setError('Inicia sesión para ver tus opciones de trabajo.');
      setSession(data.session);
      setAuthLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (!nextSession) {
        setProfile(null);
        setError('Inicia sesión para ver tus opciones de trabajo.');
      }
    });

    return () => {
      active = false;
      listener.subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!supabase || !session) {
      setProfile(null);
      setProfileLoading(false);
      return;
    }

    let active = true;
    setProfileLoading(true);
    setError('');
    void supabase
      .from('profiles')
      .select('wallet_address, full_name, role')
      .eq('user_id', session.user.id)
      .maybeSingle()
      .then(({ data, error: profileError }) => {
        if (!active) return;
        if (profileError) setError('Supabase no permitió leer tu perfil. Revisa las políticas RLS de profiles.');
        else if (data) setProfile(data as Profile);
        else setError('Completa tu perfil antes de abrir las opciones de trabajo.');
        setProfileLoading(false);
      });

    return () => {
      active = false;
    };
  }, [session?.user.id]);

  useEffect(() => {
    if (session) setError('');
  }, [session?.user.id]);

  if (authLoading || profileLoading) return <div className="auth-card auth-empty">Cargando tu espacio…</div>;

  return (
    <section className="auth-card workspace-card">
      <div className="auth-title-row">
        <div>
          <p className="eyebrow auth-eyebrow">{profile ? (profile.role === 'cliente' ? 'ESPACIO DEL CLIENTE' : 'ESPACIO DEL FREELANCER') : 'ACCESO SEGURO'}</p>
          <h1>{section === 'history' ? 'Historial de contratos' : 'Crear contrato'}</h1>
        </div>
        {profile && <span className="auth-badge">{profile.role === 'cliente' ? 'Cliente' : 'Freelancer'}</span>}
      </div>

      {error ? (
        <div className="auth-message auth-message-error" role="alert"><p>{error}</p><Link href="/">Volver al acceso</Link></div>
      ) : profile && section === 'create' && profile.role !== 'freelancer' ? (
        <div className="auth-message" role="status"><p>Solo el freelancer puede iniciar un contrato. Desde aquí puedes consultar tus acuerdos.</p></div>
      ) : section === 'history' ? (
        <div className="workspace-empty">
          <p className="field-label">CONTRATOS</p>
          <h2>Aún no hay contratos para mostrar</h2>
          <p>Cuando crees o recibas un acuerdo, su estado aparecerá aquí. La conexión del historial se completa junto con la creación del contrato.</p>
          {profile?.role === 'freelancer' && <Link className="button button-primary workspace-primary-link" href="/contrato/nuevo">Crear contrato</Link>}
        </div>
      ) : (
        <div className="workspace-empty">
          <p className="field-label">NUEVO ACUERDO</p>
          <h2>Prepararemos el contrato en el siguiente bloque</h2>
          <p>El menú y el acceso por rol ya están listos. El formulario se conectará a Supabase y al programa cuando implementemos la creación de contratos.</p>
          <Link className="button button-secondary workspace-primary-link" href="/contratos">Volver al historial</Link>
        </div>
      )}

      <Link className="text-button workspace-back" href="/">Volver a mi cuenta</Link>
    </section>
  );
}
