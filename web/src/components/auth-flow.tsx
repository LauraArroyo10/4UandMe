'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { isAddress } from '@solana/kit';
import {
  useConnectedWallet,
  useConnect,
  useWallets,
  WalletReadyGate,
} from '@solana/kit-plugin-wallet/react';
import { useClient } from '@solana/react';
import type { Session, User } from '@supabase/supabase-js';
import { client, type AppClient } from '@/app/providers';
import { buildProfileInsert, validateOnboarding, type ProfileRole } from '@/lib/onboarding';
import { workspaceLinks } from '@/lib/workspace';
import { supabase } from '@/lib/supabase';

const DEVNET_CHAIN = 'solana:devnet';
const MESSAGE_SIGNING = 'solana:signMessage';
const TRANSACTION_SIGNING = ['solana:signTransaction', 'solana:signAndSendTransaction'];

function supports(wallet: { chains: readonly string[]; features: readonly string[] }) {
  return wallet.chains.includes(DEVNET_CHAIN)
    && wallet.features.includes(MESSAGE_SIGNING)
    && TRANSACTION_SIGNING.some((feature) => wallet.features.includes(feature));
}

function walletCompatibility(wallet: { chains: readonly string[]; features: readonly string[] }) {
  if (!wallet.chains.includes(DEVNET_CHAIN)) return 'No anuncia soporte para Solana Devnet.';
  if (!wallet.features.includes(MESSAGE_SIGNING)) return 'No permite firmar mensajes para iniciar sesión.';
  if (!TRANSACTION_SIGNING.some((feature) => wallet.features.includes(feature))) return 'No permite firmar transacciones de Solana.';
  return null;
}

type Profile = {
  user_id: string;
  wallet_address: string;
  full_name: string;
  email: string;
  role: ProfileRole;
  adult_confirmed: boolean;
  data_consent_at: string;
};

type WalletSignInInput = Parameters<AppClient['wallet']['signIn']>[1];

function walletAddressFromUser(user: User | null): string | null {
  for (const identity of user?.identities ?? []) {
    const data = identity.identity_data as Record<string, unknown> | null;
    const candidates = [data?.address, data?.wallet_address, identity.id, data?.sub];
    const address = candidates.find((candidate): candidate is string =>
      typeof candidate === 'string' && isAddress(candidate),
    );
    if (address) return address;
  }
  return null;
}

function shortError(error: unknown) {
  const details = errorRecord(error);
  const message = details.message;
  const lower = message.toLowerCase();
  if (lower.includes('web3_provider_disabled') || lower.includes('web3 provider is disabled')) {
    return 'Activa Web3 Wallet → Solana en los proveedores de autenticación de tu proyecto Supabase.';
  }
  if (lower.includes('user rejected') || lower.includes('user cancelled') || lower.includes('declined')) {
    return 'Cancelaste la firma en la wallet. No se hizo ninguna transacción.';
  }
  if (details.code === '42501' || lower.includes('row-level security') || lower.includes('permission denied')) {
    return 'Supabase bloqueó el acceso al perfil. Revisa que la migración de profiles y sus políticas RLS estén aplicadas.';
  }
  if (details.code === '23505' || lower.includes('duplicate key')) {
    return 'Ya existe un perfil con esa wallet. Cierra sesión y verifica que estés usando la cuenta correcta.';
  }
  if (details.code === 'PGRST205' || lower.includes('schema cache') || lower.includes('relation') && lower.includes('does not exist')) {
    return 'Supabase no encuentra la tabla de perfiles. Ejecuta la migración supabase/migrations/202611280001_profiles.sql en el SQL Editor.';
  }
  if (lower.includes('failed to fetch') || lower.includes('network')) {
    return 'No se pudo conectar con Supabase. Comprueba la URL del proyecto y tu conexión.';
  }
  if (lower.includes('invalid api key') || lower.includes('apikey') || lower.includes('invalid jwt')) {
    return 'Supabase rechazó la clave pública. Revisa NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY en Vercel.';
  }
  if (lower.includes('invalid url') || lower.includes('malformed url')) {
    return 'La URL de Supabase no tiene un formato válido. Debe empezar con https:// y terminar en .supabase.co.';
  }
  return 'No se pudo completar este paso. Revisa la configuración de Supabase y vuelve a intentarlo.';
}

function errorRecord(error: unknown) {
  if (typeof error === 'object' && error !== null) {
    const value = error as Record<string, unknown>;
    return {
      name: typeof value.name === 'string' ? value.name : 'Error',
      code: typeof value.code === 'string' ? value.code : '',
      status: typeof value.status === 'number' || typeof value.status === 'string' ? String(value.status) : '',
      message: typeof value.message === 'string' ? value.message : String(error),
    };
  }
  return { name: 'Error', code: '', status: '', message: String(error) };
}

function safeErrorDetail(error: unknown) {
  const value = errorRecord(error);
  const message = value.message
    .replace(/https?:\/\/\S+/gi, '[URL ocultada]')
    .replace(/Bearer\s+\S+/gi, 'Bearer [oculto]')
    .replace(/\beyJ[A-Za-z0-9._-]{20,}\b/g, '[token ocultado]')
    .slice(0, 400);
  return [value.name, value.code && `código ${value.code}`, value.status && `estado ${value.status}`, message]
    .filter(Boolean)
    .join(' · ');
}

function WalletAuthFlow() {
  const router = useRouter();
  const appClient = useClient<AppClient>();
  const wallets = useWallets(appClient);
  const connected = useConnectedWallet(appClient);
  const { dispatch: connect } = useConnect(appClient);
  const walletAddressRef = useRef<string | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [role, setRole] = useState<ProfileRole | ''>('');
  const [adultConfirmed, setAdultConfirmed] = useState(false);
  const [dataConsent, setDataConsent] = useState(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [formError, setFormError] = useState('');
  const [messageDetail, setMessageDetail] = useState('');
  const [formErrorDetail, setFormErrorDetail] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [returnPath, setReturnPath] = useState('');
  const signingOutForWalletChange = useRef(false);

  useEffect(() => {
    const requested = new URLSearchParams(window.location.search).get('returnTo');
    if (requested === '/contratos' || requested === '/invitacion' || requested === '/contrato/nuevo') setReturnPath(requested ?? '');
  }, []);

  useEffect(() => {
    if (profile && returnPath) router.replace(returnPath);
  }, [profile?.user_id, returnPath, router]);

  useEffect(() => {
    if (!supabase) {
      setAuthLoading(false);
      return;
    }
    let active = true;
    void supabase.auth.getSession().then(({ data, error }) => {
      if (!active) return;
      if (error) setMessage('No pudimos recuperar tu sesión de Supabase. Inicia sesión de nuevo.');
      setSession(data.session);
      setAuthLoading(false);
    });
    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (!nextSession) {
        walletAddressRef.current = null;
        setProfile(null);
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
      return;
    }
    let active = true;
    setProfileLoading(true);
    setFormError('');
    void supabase
      .from('profiles')
      .select('user_id, wallet_address, full_name, email, role, adult_confirmed, data_consent_at')
      .eq('user_id', session.user.id)
      .maybeSingle()
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setFormError(shortError(error));
          setFormErrorDetail(safeErrorDetail(error));
        } else if (data) {
          const savedProfile = data as Profile;
          setProfile(savedProfile);
          walletAddressRef.current = savedProfile.wallet_address;
        } else {
          walletAddressRef.current = walletAddressRef.current ?? walletAddressFromUser(session.user);
        }
        setProfileLoading(false);
      });
    return () => {
      active = false;
    };
  }, [session?.user.id]);

  useEffect(() => {
    if (!session || authLoading || profileLoading || signingOutForWalletChange.current) return;
    const authenticatedAddress = profile?.wallet_address
      ?? walletAddressRef.current
      ?? walletAddressFromUser(session.user);
    if (!authenticatedAddress) return;
    const currentAddress = connected?.account.address ?? null;
    if (currentAddress === authenticatedAddress) return;

    signingOutForWalletChange.current = true;
    void supabase?.auth.signOut().finally(() => {
      walletAddressRef.current = null;
      setProfile(null);
      setSession(null);
      setMessage(currentAddress
        ? 'La cuenta de wallet cambió. Cerramos la sesión; inicia sesión con la cuenta elegida.'
        : 'La wallet se desconectó. Cerramos la sesión por seguridad.');
      signingOutForWalletChange.current = false;
    });
  }, [session, authLoading, profileLoading, profile?.wallet_address, connected?.account.address]);

  async function signInWithWallet() {
    setMessage('');
    setFormError('');
    setMessageDetail('');
    setFormErrorDetail('');
    if (!supabase) {
      setMessage('Configura NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY en web/.env.local.');
      return;
    }
    if (!connected) {
      setMessage('Primero conecta tu wallet de Solana.');
      return;
    }
    const liveWallet = appClient.wallet.getState().connected;
    if (!supports(connected.wallet) || !supports(connected.account)) {
      setMessage(walletCompatibility(connected.account) ?? walletCompatibility(connected.wallet) ?? 'Esta cuenta de wallet no es compatible con Devnet.');
      return;
    }
    if (!liveWallet?.signer || !connected.supportedTransactionVersions.has(0)) {
      setMessage('Esta wallet no puede firmar transacciones v0 en Devnet. Elige otra wallet compatible.');
      return;
    }

    setPending(true);
    try {
      const connectedAddress = connected.account.address;
      walletAddressRef.current = connectedAddress;
      const supportsNativeSignIn = connected.wallet.features.includes('solana:signIn');
      const walletForSupabase = {
        publicKey: { toBase58: () => connectedAddress },
        ...(supportsNativeSignIn
          ? {
              signIn: async (...inputs: WalletSignInInput[]) => {
                const input = inputs[0];
                if (!input) throw new Error('Supabase no proporcionó los datos para iniciar sesión.');
                const output = await appClient.wallet.signIn(connected.wallet, {
                  ...input,
                  address: connectedAddress,
                  chainId: DEVNET_CHAIN,
                });
                const current = appClient.wallet.getState().connected?.account.address;
                if (current !== connectedAddress || output.account.address !== connectedAddress) {
                  throw new Error('La wallet devolvió una cuenta distinta a la seleccionada.');
                }
                return {
                  ...output,
                  account: {
                    ...output.account,
                    publicKey: Uint8Array.from(output.account.publicKey),
                  },
                  signedMessage: Uint8Array.from(output.signedMessage),
                  signature: Uint8Array.from(output.signature),
                };
              },
            }
          : {
              signMessage: async (messageBytes: Uint8Array) => {
                const signature = await appClient.wallet.signMessage(messageBytes);
                const current = appClient.wallet.getState().connected?.account.address;
                if (current !== connectedAddress) throw new Error('La cuenta de wallet cambió durante la firma.');
                return Uint8Array.from(signature);
              },
            }),
      };
      const { data, error } = await supabase.auth.signInWithWeb3({
        chain: 'solana',
        wallet: walletForSupabase,
        statement: 'Firmo para iniciar sesion en 4U and Me. Esta firma no es una transaccion y no mueve fondos.',
        options: { signInWithSolana: { chainId: DEVNET_CHAIN } },
      });
      if (error) throw error;
      if (!data.session) throw new Error('Supabase no devolvió una sesión autenticada.');
      setSession(data.session);
      setMessage('Wallet verificada. Completa tu perfil para continuar.');
    } catch (error) {
      setMessage(shortError(error));
      setMessageDetail(safeErrorDetail(error));
    } finally {
      setPending(false);
    }
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setMessage('');
    setFormError('');
    setMessageDetail('');
    setFormErrorDetail('');
    if (!supabase || !session) {
      setFormError('Inicia sesión con tu wallet antes de guardar el perfil.');
      return;
    }
    const input = { fullName: name, email, role, adultConfirmed, dataConsent };
    const validationError = validateOnboarding(input);
    if (validationError) {
      setFormError(validationError);
      return;
    }
    const walletAddress = walletAddressRef.current ?? walletAddressFromUser(session.user);
    if (!walletAddress) {
      setFormError('Vuelve a verificar la wallet para asociarla con este perfil.');
      return;
    }

    setPending(true);
    try {
      const record = buildProfileInsert(
        session.user.id,
        walletAddress,
        input,
        new Date().toISOString(),
      );
      const { data, error } = await supabase
        .from('profiles')
        .insert(record)
        .select('user_id, wallet_address, full_name, email, role, adult_confirmed, data_consent_at')
        .single();
      if (error) throw error;
      setProfile(data as Profile);
      setMessage('Perfil guardado. Tu nombre y correo permanecen fuera de la cadena.');
    } catch (error) {
      setFormError(shortError(error));
      setFormErrorDetail(safeErrorDetail(error));
    } finally {
      setPending(false);
    }
  }

  async function signOut() {
    if (!supabase) return;
    const { error } = await supabase.auth.signOut();
    if (error) setMessage('No se pudo cerrar la sesión. Inténtalo otra vez.');
    else {
      setSession(null);
      setProfile(null);
      setMessage('Sesión cerrada.');
    }
  }

  const isConfigured = Boolean(supabase);
  const address = profile?.wallet_address ?? walletAddressRef.current ?? connected?.account.address ?? null;

  return (
    <div className="auth-card">
      <div className="auth-title-row">
        <div>
          <p className="eyebrow auth-eyebrow">ACCESO SEGURO</p>
          <h2>{profile ? 'Tu cuenta' : session ? 'Completa tu perfil' : 'Inicia sesión'}</h2>
        </div>
        <span className="auth-badge">{profile ? 'Lista' : 'Bloque A'}</span>
      </div>
      <p className="auth-intro">
        Verificamos que controlas la wallet con una firma sin transacción. Tu nombre y correo se guardan en Supabase, nunca en Solana.
      </p>

      {!isConfigured && (
        <div className="auth-message" role="status">
          <strong>Falta conectar Supabase</strong>
          <p>Configura NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_ANON_KEY en web/.env.local y reinicia Next.js.</p>
        </div>
      )}

      {authLoading ? (
        <div className="auth-empty">Comprobando sesión…</div>
      ) : !session ? (
        <>
          <div className="auth-wallet-row">
            <div>
              <span className="field-label">ELIGE TU WALLET · SOLANA DEVNET</span>
              {connected ? (
                <code className="full-address">{connected.account.address}</code>
              ) : (
                <span className="subtle">Selecciona una wallet compatible. La misma se usará para entrar y firmar.</span>
              )}
            </div>
          </div>
          <div className="wallet-picker" role="list" aria-label="Wallets detectadas">
            {wallets.map((wallet) => {
              const reason = walletCompatibility(wallet);
              const isSelected = connected?.wallet.name === wallet.name;
              return (
                <div className={`wallet-option${isSelected ? ' wallet-option-selected' : ''}`} key={wallet.name} role="listitem">
                  {wallet.icon ? <img className="wallet-icon" src={wallet.icon} alt="" /> : <span className="wallet-icon wallet-icon-fallback" aria-hidden="true">{wallet.name.slice(0, 1)}</span>}
                  <span className="wallet-option-copy"><strong>{wallet.name}</strong><small>{reason ?? (isSelected ? 'Conectada · Solana Devnet' : 'Compatible · Solana Devnet')}</small></span>
                  <button className="button button-secondary" disabled={Boolean(reason) || pending || isSelected} onClick={() => { setMessage(''); void connect(wallet); }}>
                    {isSelected ? 'Elegida' : reason ? 'No compatible' : 'Elegir'}
                  </button>
                </div>
              );
            })}
            {!wallets.length && <div className="auth-message" role="status"><strong>No se detectaron wallets compatibles</strong><p>Instala o abre una wallet con Wallet Standard y soporte para Solana Devnet. En celular, abre esta página desde el navegador integrado de tu wallet.</p></div>}
          </div>
          <button
            className="button button-primary"
            disabled={!isConfigured || !connected || pending}
            onClick={() => void signInWithWallet()}
          >
            {pending ? 'Esperando firma…' : connected ? 'Continuar con esta wallet' : 'Conecta tu wallet para continuar'}
          </button>
          <p className="auth-hint">La wallet mostrará una firma de mensaje para entrar; no mueve fondos. En celular, abre esta página desde el navegador de tu wallet.</p>
        </>
      ) : profileLoading ? (
        <div className="auth-empty">Buscando tu perfil…</div>
      ) : profile ? (
        <>
          <div className="profile-summary">
            <div className="profile-avatar" aria-hidden="true">{profile.full_name.trim().slice(0, 1).toUpperCase()}</div>
            <div className="profile-details">
              <strong>{profile.full_name}</strong>
              <span>{profile.email}</span>
              <span className="profile-role">{profile.role === 'cliente' ? 'Cliente' : 'Freelancer'}</span>
              {address && <code className="full-address">{address}</code>}
            </div>
            <div className="profile-actions">
              <button className="button button-secondary" aria-expanded={menuOpen} aria-controls="workspace-menu" onClick={() => setMenuOpen((open) => !open)}>
                {menuOpen ? 'Cerrar opciones' : 'Opciones'}
              </button>
              <button className="button button-secondary signout-button" onClick={() => void signOut()}>Cerrar sesión</button>
            </div>
          </div>
          {menuOpen && (
            <nav className="workspace-menu" id="workspace-menu" aria-label="Menú de opciones">
              {workspaceLinks(profile.role).map((item) => (
                <Link className="workspace-menu-link" href={item.href} key={item.href}>
                  <strong>{item.title}</strong>
                  <span>{item.description}</span>
                </Link>
              ))}
            </nav>
          )}
        </>
      ) : (
        <form className="onboarding-form" onSubmit={(event) => void saveProfile(event)}>
          {address ? (
            <div className="auth-wallet-row onboarding-wallet">
              <div><span className="field-label">WALLET VERIFICADA</span><code className="full-address">{address}</code></div>
              <span className="connected-tag">Conectada</span>
            </div>
          ) : (
            <div className="auth-message" role="status">
              <strong>Vuelve a verificar tu wallet</strong>
              <p>Conecta la misma wallet y pulsa continuar para asociarla a tu perfil.</p>
              <div className="wallet-list">
                {wallets.map((wallet) => (
                  <button className="button button-secondary" key={wallet.name} onClick={() => connect(wallet)} type="button">
                    Conectar {wallet.name}
                  </button>
                ))}
              </div>
              {connected && <button className="button button-secondary" onClick={() => void signInWithWallet()} type="button">Verificar wallet</button>}
            </div>
          )}
          <div className="form-grid auth-form-grid">
            <label className="field">
              <span className="field-label">NOMBRE</span>
              <input autoComplete="name" maxLength={100} minLength={2} required value={name} onChange={(event) => setName(event.target.value)} />
            </label>
            <label className="field">
              <span className="field-label">CORREO</span>
              <input autoComplete="email" required type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
              <span className="field-hint">Solo para gestionar tu perfil y contactarte sobre tus acuerdos.</span>
            </label>
          </div>
          <fieldset className="role-choice">
            <legend className="field-label">¿CÓMO PARTICIPARÁS?</legend>
            <label className={role === 'cliente' ? 'role-option selected' : 'role-option'}>
              <input checked={role === 'cliente'} name="role" onChange={() => setRole('cliente')} type="radio" value="cliente" />
              <span><strong>Cliente</strong><small>Publica un trabajo y acepta avances.</small></span>
            </label>
            <label className={role === 'freelancer' ? 'role-option selected' : 'role-option'}>
              <input checked={role === 'freelancer'} name="role" onChange={() => setRole('freelancer')} type="radio" value="freelancer" />
              <span><strong>Freelancer</strong><small>Crea acuerdos y entrega avances.</small></span>
            </label>
          </fieldset>
          <div className="consent-list">
            <label className="check-row">
              <input checked={adultConfirmed} onChange={(event) => setAdultConfirmed(event.target.checked)} type="checkbox" />
              <span>Confirmo que tengo 18 años o la mayoría de edad legal que corresponde en mi país.</span>
            </label>
            <label className="check-row">
              <input checked={dataConsent} onChange={(event) => setDataConsent(event.target.checked)} type="checkbox" />
              <span>Consiento que 4U&Me guarde mi nombre y correo en Supabase para administrar mi perfil y mis acuerdos. Estos datos no se publican en la blockchain.</span>
            </label>
          </div>
          <button className="button button-primary" disabled={!address || pending} type="submit">
            {pending ? 'Guardando perfil…' : 'Guardar perfil'}
          </button>
          {!address && <p className="auth-hint">Primero verifica la wallet para vincularla con esta cuenta.</p>}
        </form>
      )}

      {message && <div className="auth-message" role="status" aria-live="polite"><p>{message}</p>{messageDetail && <details className="auth-error-detail"><summary>Detalle para soporte</summary><code>{messageDetail}</code></details>}</div>}
      {formError && <div className="auth-message auth-message-error" role="alert" aria-live="assertive"><p>{formError}</p>{formErrorDetail && <details className="auth-error-detail"><summary>Detalle para soporte</summary><code>{formErrorDetail}</code></details>}</div>}
      {session && !profile && !profileLoading && <button className="text-button" onClick={() => void signOut()}>Cerrar sesión</button>}
    </div>
  );
}

export function AuthFlow() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return <div className="auth-card auth-empty">Buscando wallets compatibles…</div>;
  }

  return (
    <WalletReadyGate client={client} fallback={<div className="auth-card auth-empty">Buscando wallets compatibles…</div>}>
      <WalletAuthFlow />
    </WalletReadyGate>
  );
}
