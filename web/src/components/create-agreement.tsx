'use client';

import { useEffect, useState } from 'react';
import { isAddress, type Address } from '@solana/kit';
import { useConnectedWallet, useConnect, useWallets, WalletReadyGate } from '@solana/kit-plugin-wallet/react';
import { useClient } from '@solana/react';
import { getCrearAcuerdoInstructionAsync } from '@/generated/instructions';
import type { AppClient } from '@/app/providers';

const DEFAULT_CLIENT = '2AQSsoXoD3jSnXRB859F4t3HCeDAFjowxfqxdsUV4Xmc';
const EXPECTED_FREELANCER = 'FqDaA5GKw4irztaws2D3Tqy8WoY2rJ8QuvHVX8FD4pjd';
const DEFAULT_MEDIATOR = 'Fcxn5UMyVHrDN3tDWR1mC5eVhaShHYW6srnjHQia1nVz';
const SYSTEM_PROGRAM = '11111111111111111111111111111111';
const PROGRAM_ID = process.env.NEXT_PUBLIC_PROGRAM_ID;
const MINT_ADDRESS = process.env.NEXT_PUBLIC_MINT_ADDRESS;

function humanError(error: unknown) {
  const message = error instanceof Error ? error.message.toLowerCase() : '';
  if (message.includes('rejected') || message.includes('declined')) return 'Cancelaste la firma en tu wallet. No se creó ningún acuerdo.';
  if (message.includes('insufficient') || message.includes('lamport')) return 'A esta wallet le falta SOL de prueba para pagar la creación del acuerdo.';
  if (message.includes('already in use') || message.includes('already initialized')) return 'Ya existe un acuerdo con ese identificador. Inténtalo otra vez.';
  if (message.includes('blockhash') || message.includes('expired') || message.includes('last block') || message.includes('network has progressed')) return 'La solicitud caducó mientras revisabas la confirmación en Phantom. No se creó el acuerdo; pulsa Crear acuerdo para preparar una transacción nueva.';
  if (message.includes('unsupported transaction') || message.includes('transaction version')) return 'Phantom no aceptó el formato de la transacción. Actualiza Phantom e inténtalo otra vez.';
  if (message.includes('failed to fetch') || message.includes('networkerror')) return 'No se pudo conectar con Devnet. Comprueba internet y vuelve a intentarlo.';
  if (message.includes('accountnotfound') || message.includes('account not found')) return 'Falta una cuenta necesaria en Devnet. Verifica la wallet y el token de prueba.';
  if (message.includes('failed when it was simulated')) return 'Devnet rechazó la operación durante la simulación. Abre el detalle para ver el motivo exacto.';
  if (message.includes('simulation') || message.includes('custom program error')) return 'El programa rechazó la creación. Revisa el detalle técnico para identificar el requisito que falló.';
  return 'No pudimos crear el acuerdo en devnet. Comprueba la red y vuelve a intentarlo.';
}

function safeErrorDetail(error: unknown) {
  const details: string[] = [];
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current; depth += 1) {
    if (typeof current !== 'object') {
      details.push(String(current));
      break;
    }
    const item = current as { name?: string; message?: string; cause?: unknown; context?: Record<string, unknown> };
    if (item.message) details.push(`${item.name ?? 'Error'}: ${item.message}`);
    const logs = item.context?.logs;
    if (Array.isArray(logs) && logs.length) details.push(`Logs: ${logs.slice(-10).join(' | ')}`);
    const transactionError = item.context?.err;
    if (transactionError) details.push(`RPC err: ${JSON.stringify(transactionError)}`);
    current = item.cause;
  }
  const detail = details.join(' → ') || 'Error inesperado';
  return detail
    .replace(/\b[1-9A-HJ-NP-Za-km-z]{80,100}\b/g, '[dato omitido]')
    .replace(/\b(?:\d{1,3},\s*){63,}\d{1,3}\b/g, '[dato omitido]')
    .slice(0, 1400);
}

function randomU64() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return new DataView(bytes.buffer).getBigUint64(0, true);
}

function WalletCreateAgreement() {
  const client = useClient<AppClient>();
  const wallets = useWallets(client);
  const connected = useConnectedWallet(client);
  const { dispatch: connect } = useConnect(client);
  const [programStatus, setProgramStatus] = useState<'checking' | 'available' | 'missing' | 'error' | 'unconfigured'>(
    PROGRAM_ID && isAddress(PROGRAM_ID) ? 'checking' : 'unconfigured',
  );
  const [payerStatus, setPayerStatus] = useState<'disconnected' | 'checking' | 'ready' | 'wrong-wallet' | 'wrong-signer' | 'missing' | 'not-system' | 'low-balance' | 'error'>('disconnected');
  const [payerLamports, setPayerLamports] = useState<bigint | null>(null);
  const [clientAddress, setClientAddress] = useState(DEFAULT_CLIENT);
  const [mediatorAddress, setMediatorAddress] = useState(DEFAULT_MEDIATOR);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState('');
  const [signature, setSignature] = useState('');
  const [technicalError, setTechnicalError] = useState('');

  useEffect(() => {
    let current = true;
    if (!PROGRAM_ID || !isAddress(PROGRAM_ID)) {
      setProgramStatus('unconfigured');
      return () => { current = false; };
    }
    setProgramStatus('checking');
    void client.rpc.getAccountInfo(PROGRAM_ID as Address, { commitment: 'confirmed' }).send()
      .then(({ value }) => {
        if (current) setProgramStatus(value?.executable ? 'available' : 'missing');
      })
      .catch(() => {
        if (current) setProgramStatus('error');
      });
    return () => { current = false; };
  }, [client]);

  useEffect(() => {
    let current = true;
    const address = connected?.account.address;
    if (!address) {
      setPayerStatus('disconnected');
      setPayerLamports(null);
      return () => { current = false; };
    }
    setPayerStatus('checking');
    void client.rpc.getAccountInfo(address as Address, { commitment: 'confirmed' }).send()
      .then(({ value }) => {
        if (!current) return;
        setPayerLamports(value?.lamports ?? null);
        if (address !== EXPECTED_FREELANCER) setPayerStatus('wrong-wallet');
        else if (client.payer.address !== address) setPayerStatus('wrong-signer');
        else if (!value) setPayerStatus('missing');
        else if (value.owner !== SYSTEM_PROGRAM) setPayerStatus('not-system');
        else if (value.lamports < BigInt(1_000_000)) setPayerStatus('low-balance');
        else setPayerStatus('ready');
      })
      .catch(() => {
        if (current) setPayerStatus('error');
      });
    return () => { current = false; };
  }, [client, connected?.account.address]);

  async function create() {
    setMessage('');
    setSignature('');
    setTechnicalError('');
    if (!connected) return setMessage('Conecta primero la wallet del freelancer para continuar.');
    if (!isAddress(clientAddress) || !isAddress(mediatorAddress)) return setMessage('Revisa que las direcciones del cliente y del mediador sean válidas.');
    if (!PROGRAM_ID || PROGRAM_ID === 'YOUR_PROGRAM_ID' || !isAddress(PROGRAM_ID)) return setMessage('Falta configurar la dirección pública del programa.');
    if (!MINT_ADDRESS || !isAddress(MINT_ADDRESS)) return setMessage('Falta configurar la dirección del token de prueba.');

    setPending(true);
    try {
      const instruction = await getCrearAcuerdoInstructionAsync({
        freelancer: client.payer,
        mint: MINT_ADDRESS as Address,
        client: clientAddress as Address,
        mediator: mediatorAddress as Address,
        agreementId: randomU64(),
        totalAmount: BigInt(100_000_000),
        advanceCount: 2,
        reviewWindowSeconds: BigInt(60),
      }, { programAddress: PROGRAM_ID as Address });
      const result = await client.sendTransaction([instruction]);
      setSignature(String(result.context.signature));
      setMessage('Acuerdo creado. El cliente puede revisarlo y aceptarlo.');
    } catch (error) {
      setMessage(humanError(error));
      setTechnicalError(safeErrorDetail(error));
    } finally {
      setPending(false);
    }
  }

  return <>
    <div className="wallet-row">
      {connected ? <><div><span className="field-label">WALLET DEL FREELANCER</span><code className="full-address">{connected.account.address}</code><span className="subtle">Saldo para comisiones: {payerLamports === null ? 'consultando…' : `${(Number(payerLamports) / 1_000_000_000).toFixed(4)} SOL`}</span></div><span className="connected-tag">Conectada</span></> : <>
        <div><span className="field-label">WALLET DEL FREELANCER</span><span className="subtle">Conecta para crear el acuerdo</span></div>
        <div className="wallet-list">{wallets.length ? wallets.map((wallet) => <button className="button button-secondary" key={wallet.name} onClick={() => connect(wallet)}>Conectar {wallet.name}</button>) : <span className="subtle">Abre Phantom u otra wallet compatible</span>}</div>
      </>}
    </div>

    <div className="form-grid">
      <label className="field"><span className="field-label">DIRECCIÓN DEL CLIENTE</span><input value={clientAddress} onChange={(event) => setClientAddress(event.target.value.trim())} spellCheck={false} autoComplete="off" /><span className="field-hint">Wallet que recibirá la solicitud de aceptación.</span></label>
      <label className="field"><span className="field-label">DIRECCIÓN DEL MEDIADOR</span><input value={mediatorAddress} onChange={(event) => setMediatorAddress(event.target.value.trim())} spellCheck={false} autoComplete="off" /><span className="field-hint">Puede ayudar a resolver una disputa.</span></label>
    </div>

    <div className="terms-card">
      <div className="terms-title"><span>Resumen del acuerdo</span><span className="token-label">USDC de prueba</span></div>
      <div className="terms-row"><span>Monto total</span><strong>100 USDC</strong></div>
      <div className="terms-row"><span>Avances</span><strong>2 · 25 USDC cada uno</strong></div>
      <div className="terms-row"><span>Tiempo para revisar</span><strong>60 segundos</strong></div>
      <div className="terms-row money-row"><span>Dinero en custodia</span><strong>0 USDC · aún no depositado</strong></div>
    </div>

    <button className="button button-primary" aria-describedby="create-disabled-reason" disabled={!connected || pending || programStatus !== 'available' || payerStatus !== 'ready'} onClick={create}>{pending ? 'Esperando confirmación…' : 'Crear acuerdo'}</button>
    {(!connected || programStatus !== 'available' || payerStatus !== 'ready' || pending) && <div id="create-disabled-reason" className="blocker-toast" role="status" aria-live="polite">
      <strong>{pending ? 'Confirma en tu wallet' : 'Para crear el acuerdo falta:'}</strong>
      {!connected && <p>1. Conectar la wallet del freelancer a Devnet.</p>}
      {payerStatus === 'checking' && <p>Comprobando que la wallet conectada sea el freelancer y pueda pagar…</p>}
      {payerStatus === 'wrong-wallet' && <p>La cuenta conectada no es la wallet fija del freelancer. En Phantom selecciona {EXPECTED_FREELANCER}.</p>}
      {payerStatus === 'wrong-signer' && <p>La wallet conectada y la wallet que firmaría no coinciden. Desconecta Phantom y vuelve a conectarla.</p>}
      {payerStatus === 'missing' && <p>La cuenta del freelancer no aparece en Devnet. Cambia a Solana Devnet en Phantom.</p>}
      {payerStatus === 'not-system' && <p>La wallet seleccionada no es una cuenta normal de SOL y no puede pagar esta operación. Cambia a la cuenta del freelancer.</p>}
      {payerStatus === 'low-balance' && <p>La wallet del freelancer necesita más SOL de Devnet para pagar rent y comisiones.</p>}
      {payerStatus === 'error' && <p>No se pudo consultar la wallet en Devnet. Comprueba la conexión y vuelve a cargar.</p>}
      {programStatus === 'checking' && <p>2. Estamos comprobando el programa en Devnet.</p>}
      {programStatus === 'unconfigured' && <p>2. Configurar NEXT_PUBLIC_PROGRAM_ID en <code>web/.env.local</code>.</p>}
      {programStatus === 'missing' && <p>2. Desplegar el programa en Devnet o configurar la dirección donde ya está desplegado y usar su IDL. La dirección actual no tiene programa.</p>}
      {programStatus === 'error' && <p>2. No se pudo consultar Devnet. Comprueba la conexión y vuelve a cargar.</p>}
      {pending && <p>Aprueba la operación para continuar.</p>}
    </div>}
    {connected && programStatus === 'available' && payerStatus === 'ready' && <p className="action-hint">Tu wallet te pedirá confirmar la operación y cubrir una pequeña comisión con SOL de devnet.</p>}
    {message && <div className={signature ? 'notice success' : 'notice'} role="status">{message}{signature && <a href={`https://explorer.solana.com/tx/${signature}?cluster=devnet`} target="_blank" rel="noreferrer"> Ver operación en Solana Explorer</a>}{technicalError && <details className="error-detail"><summary>Ver detalle para soporte</summary><code>{technicalError}</code></details>}</div>}
  </>;
}

function WalletSection() {
  const client = useClient<AppClient>();
  return <WalletReadyGate client={client} fallback={<div className="wallet-row subtle">Buscando wallets compatibles…</div>}><WalletCreateAgreement /></WalletReadyGate>;
}

export function CreateAgreement() {
  const [hydrated, setHydrated] = useState(false);
  useEffect(() => setHydrated(true), []);

  return <div className="agreement-card">
    {hydrated ? <WalletSection /> : <div className="wallet-row subtle">Buscando wallets compatibles…</div>}
  </div>;
}
