'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ChangeEvent, type DragEvent, type FormEvent } from 'react';
import { AccountRole, getAddressDecoder, getAddressEncoder, getProgramDerivedAddress, isAddress, type Address, type Instruction } from '@solana/kit';
import { useConnectedWallet } from '@solana/kit-plugin-wallet/react';
import { useClient } from '@solana/react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { fetchAgreement } from '@/generated/accounts';
import { getAceptarAcuerdoInstruction, getAprobarAvanceInstruction, getCrearAcuerdoInstructionAsync, getDepositarTramoInstructionAsync, getEntregarAvanceInstruction, getMarcarNoCorrespondeInstruction } from '@/generated/instructions';
import { findAgreementPda } from '@/generated/pdas';
import { amountToBaseUnits, contractHashHex, type ContractTerms } from '@/lib/contracts';
import { deliveryHashForFiles, hasExpectedFileSignature, MAX_PROJECT_FILE_BYTES, PRIVATE_FILES_BUCKET, projectFileFormat, validateProjectFileDescriptor } from '@/lib/file-validation';
import type { ProfileRole } from '@/lib/onboarding';
import { supabase } from '@/lib/supabase';
import type { AppClient } from '@/app/providers';

const PROGRAM_ID = process.env.NEXT_PUBLIC_PROGRAM_ID;
const MINT_ADDRESS = process.env.NEXT_PUBLIC_MINT_ADDRESS;
const RPC_URL = process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim() || 'https://api.devnet.solana.com';
const UPGRADEABLE_LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111';
const TOKEN_PROGRAM_ID = 'TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA' as Address;
const ASSOCIATED_TOKEN_PROGRAM_ID = 'ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL' as Address;
const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111' as Address;
const USDC_DECIMALS = 6;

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
type ContractMessage = { id: string; author_user_id: string; body: string; created_at: string };
type AdvanceFileRow = { id: string; contract_id: string; advance_index: number; kind: 'preview' | 'final'; slot: number; storage_path: string; sha256: string; mime_type: string; size_bytes: number; uploaded_by: string; created_at: string };

const STATUS: Record<string, string> = {
  draft: 'Borrador', invited: 'Invitación enviada', client_claimed: 'Wallet del cliente vinculada',
  wallet_confirmed: 'Wallet confirmada · listo para publicar', published: 'Publicado en Devnet',
  accepted: 'Aceptado en Devnet', funded: 'Depósito confirmado en Devnet',
  paused: 'Pausado', disputed: 'En disputa', closed: 'Cerrado',
};

export function ProjectContract({ id }: { id: string }) {
  const client = useClient<AppClient>();
  const connected = useConnectedWallet(client);
  const transactionLock = useRef(false);
  const [loading, setLoading] = useState(true);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [contract, setContract] = useState<ContractRow | null>(null);
  const [hash, setHash] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [chainReason, setChainReason] = useState('checking');
  const [statusRetry, setStatusRetry] = useState(0);
  const [chainAgreement, setChainAgreement] = useState<Awaited<ReturnType<typeof readAgreement>> | null>(null);
  const [clientTokenBalance, setClientTokenBalance] = useState<bigint | null>(null);
  const [chainBusy, setChainBusy] = useState(false);
  const [signature, setSignature] = useState('');
  const [syncState, setSyncState] = useState<'connecting' | 'live' | 'offline'>('connecting');
  const [error, setError] = useState('');
  const [messages, setMessages] = useState<ContractMessage[]>([]);
  const [messageDraft, setMessageDraft] = useState('');
  const [messageBusy, setMessageBusy] = useState(false);
  const [notApplicableReasonDrafts, setNotApplicableReasonDrafts] = useState<Record<number, string>>({});
  const [advanceFiles, setAdvanceFiles] = useState<AdvanceFileRow[]>([]);
  const [fileSchemaAvailable, setFileSchemaAvailable] = useState(false);
  const [fileServiceAvailable, setFileServiceAvailable] = useState(false);
  const [fileBusy, setFileBusy] = useState(false);
  const [fileError, setFileError] = useState('');
  const [previewUrls, setPreviewUrls] = useState<Record<string, string>>({});
  const [downloadBusy, setDownloadBusy] = useState<string | null>(null);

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
      const { data: messageData } = await sb.from('contract_messages').select('id, author_user_id, body, created_at').eq('contract_id', id).order('created_at');
      if (active && messageData) setMessages(messageData as ContractMessage[]);
      const { data: fileData, error: fileQueryError } = await sb.from('contract_advance_files')
        .select('id, contract_id, advance_index, kind, slot, storage_path, sha256, mime_type, size_bytes, uploaded_by, created_at')
        .eq('contract_id', id).order('advance_index').order('kind').order('slot');
      if (active) {
        setFileSchemaAvailable(!fileQueryError);
        if (fileData) setAdvanceFiles(fileData as AdvanceFileRow[]);
      }
      setLoading(false);
      channel = sb.channel(`contract-${id}-${data.session.user.id}`)
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'contracts', filter: `id=eq.${id}` }, () => {
          void sb.from('contracts').select('id, contract_number, freelancer_user_id, client_user_id, freelancer_wallet, client_wallet, mediator_wallet, mint_address, title, description, terms, status, wallet_confirmed_at').eq('id', id).maybeSingle()
            .then(({ data: refreshed }) => { if (active && refreshed) setContract(refreshed as ContractRow); });
        })
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'contract_messages', filter: `contract_id=eq.${id}` }, (payload) => {
          const next = payload.new as ContractMessage;
          setMessages((current) => current.some((item) => item.id === next.id) ? current : [...current, next].sort((a, b) => a.created_at.localeCompare(b.created_at)));
        })
        .on('postgres_changes', { event: '*', schema: 'public', table: 'contract_advance_files', filter: `contract_id=eq.${id}` }, () => {
          void sb.from('contract_advance_files').select('id, contract_id, advance_index, kind, slot, storage_path, sha256, mime_type, size_bytes, uploaded_by, created_at')
            .eq('contract_id', id).order('advance_index').order('kind').order('slot')
            .then(({ data: refreshedFiles }) => { if (active && refreshedFiles) setAdvanceFiles(refreshedFiles as AdvanceFileRow[]); });
        })
        .subscribe((status) => {
          if (!active) return;
          setSyncState(status === 'SUBSCRIBED' ? 'live' : status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED' ? 'offline' : 'connecting');
        });
    });
    return () => { active = false; if (channel) void sb.removeChannel(channel); };
  }, [id]);

  useEffect(() => {
    let active = true;
    void fetch('/api/project-files/status', { cache: 'no-store' })
      .then((response) => response.json() as Promise<{ configured?: boolean }>)
      .then((status) => { if (active) setFileServiceAvailable(status.configured === true); })
      .catch(() => { if (active) setFileServiceAvailable(false); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!supabase || !fileSchemaAvailable) return;
    let active = true;
    const refreshPreviewUrls = async () => {
      const entries = await Promise.all(advanceFiles.filter((file) => file.kind === 'preview').map(async (file) => {
        const { data, error: signedError } = await supabase!.storage.from(PRIVATE_FILES_BUCKET).createSignedUrl(file.storage_path, 300);
        return signedError || !data ? null : [file.id, data.signedUrl] as const;
      }));
      if (active) setPreviewUrls(Object.fromEntries(entries.filter((entry): entry is readonly [string, string] => entry !== null)));
    };
    void refreshPreviewUrls();
    return () => { active = false; };
  }, [advanceFiles, fileSchemaAvailable]);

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
    let timer: ReturnType<typeof setTimeout> | undefined;
    let controller: AbortController | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const refresh = async () => {
      let requestStage: 'app_status' | 'program_rpc' | 'agreement_read' = 'app_status';
      try {
        const requestController = new AbortController();
        controller = requestController;
        timeout = setTimeout(() => requestController.abort(), 12_000);
        const response = await fetch('/api/devnet-program-status', { cache: 'no-store', signal: requestController.signal });
        if (!response.ok) throw new Error(`status_endpoint_error:${response.status}`);
        const result = await response.json() as { configured?: boolean; expectedHash?: string; rpcHost?: string | null; reason?: string };
        if (!active) return;
        let browserRpcHost: string;
        try {
          browserRpcHost = new URL(RPC_URL).host;
        } catch {
          setChainReason('rpc_url_invalid');
          return;
        }
        if (result.rpcHost && result.rpcHost !== browserRpcHost) {
          setChainReason('rpc_url_mismatch');
          return;
        }
        if (!result.configured || !result.expectedHash) {
          setChainReason(result.reason ?? 'missing_expected_hash');
          timer = setTimeout(() => void refresh(), 10_000);
          return;
        }
        requestStage = 'program_rpc';
        const programCheck = await verifyDeployedProgram(RPC_URL, PROGRAM_ID ?? '', result.expectedHash, requestController.signal);
        if (!active) return;
        setChainReason(programCheck);
        if (programCheck === 'verified' && contract.client_wallet && PROGRAM_ID && isAddress(PROGRAM_ID)) {
          requestStage = 'agreement_read';
          const onChain = await readAgreement(client, contract, hash);
          if (!active) return;
          setChainAgreement(onChain);
          if (onChain?.state === 1 && isAddress(contract.client_wallet) && isAddress(contract.mint_address)) {
            try {
              const clientAta = await findAssociatedTokenAddress(contract.client_wallet as Address, contract.mint_address as Address);
              const balance = await readTokenAccountAmount(client, clientAta);
              if (active) setClientTokenBalance(balance);
            } catch {
              if (active) setClientTokenBalance(null);
            }
          }
          if (!onChain || onChain.state === 0) timer = setTimeout(() => void refresh(), 4000);
        } else if (programCheck !== 'verified') {
          timer = setTimeout(() => void refresh(), 10_000);
        }
      } catch (cause) {
        if (active) {
          if (cause instanceof Error && cause.name === 'AbortError') setChainReason('rpc_timeout');
          else if (cause instanceof Error && cause.message.startsWith('status_endpoint_error:')) {
            setChainReason(`app_status_http_error:${cause.message.slice('status_endpoint_error:'.length)}`);
          }
          else if (requestStage === 'app_status') setChainReason('app_status_unavailable');
          else if (requestStage === 'agreement_read') setChainReason('agreement_read_error');
          else setChainReason('rpc_unavailable');
          timer = setTimeout(() => void refresh(), 10_000);
        }
      } finally {
        if (timeout) clearTimeout(timeout);
      }
    };
    void refresh();
    return () => { active = false; controller?.abort(); if (timer) clearTimeout(timer); if (timeout) clearTimeout(timeout); };
  }, [client, contract?.id, contract?.status, hash, statusRetry]);

  async function publishOnChain() {
    if (transactionLock.current || !contract || !connected) return;
    transactionLock.current = true;
    setChainBusy(true); setError(''); setSignature('');
    try {
      if (chainReason !== 'verified') throw new Error('No está verificado el binario del programa desplegado en Devnet.');
      if (!PROGRAM_ID || !isAddress(PROGRAM_ID) || !MINT_ADDRESS || !isAddress(MINT_ADDRESS)) throw new Error('Falta configurar el programa o el mint de Devnet.');
      if (connected.account.address !== contract.freelancer_wallet || client.payer.address !== contract.freelancer_wallet) throw new Error('Conecta la wallet del freelancer que creó este contrato.');
      if (contract.status !== 'wallet_confirmed' || !contract.client_wallet || !hash) throw new Error('Primero el cliente debe reclamar la invitación y tú confirmar su wallet.');
      if (contract.mint_address !== MINT_ADDRESS) throw new Error('El mint de esta configuración no coincide con el guardado en el contrato.');
      const existing = await readAgreement(client, contract, hash);
      if (existing) {
        setChainAgreement(existing);
        throw new Error('Este contrato ya está publicado en Devnet. No se envió una segunda transacción.');
      }
      const totalAmount = amountToBaseUnits(contract.terms.totalAmount);
      if (!totalAmount) throw new Error('El monto del contrato no es válido para el token de seis decimales.');
      const contractHash = Uint8Array.from(hash.match(/.{2}/g) ?? [], (byte) => Number.parseInt(byte, 16));
      if (contractHash.length !== 32 || contractHash.every((byte) => byte === 0)) throw new Error('No se pudo calcular un hash SHA-256 válido para el contrato.');
      const instruction = await getCrearAcuerdoInstructionAsync({
        freelancer: client.payer,
        mint: MINT_ADDRESS as Address,
        client: contract.client_wallet as Address,
        mediator: contract.mediator_wallet as Address,
        agreementId: BigInt(contract.contract_number),
        totalAmount,
        advanceCount: contract.terms.advanceCount,
        reviewWindowSeconds: BigInt(contract.terms.reviewWindowSeconds),
        contractHash,
      }, { programAddress: PROGRAM_ID as Address });
      const result = await client.sendTransaction([instruction]);
      const txSignature = String(result.context.signature);
      setSignature(txSignature);
      const verified = await waitForAgreement(client, contract, hash, 45_000, 0);
      if (!verified || verified.state !== 0) throw new Error(`La transacción ${txSignature} se envió, pero todavía no pudimos confirmar en la cadena que el acuerdo y su hash quedaron registrados. Espera unos segundos y actualiza.`);
      setChainAgreement(verified);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo publicar el contrato en Devnet.');
    } finally {
      transactionLock.current = false;
      setChainBusy(false);
    }
  }

  async function acceptOnChain() {
    if (transactionLock.current || !contract || !connected || !chainAgreement) return;
    transactionLock.current = true;
    setChainBusy(true); setError(''); setSignature('');
    try {
      if (chainReason !== 'verified') throw new Error('No está verificado el binario del programa desplegado en Devnet.');
      if (!PROGRAM_ID || !isAddress(PROGRAM_ID)) throw new Error('Falta configurar NEXT_PUBLIC_PROGRAM_ID.');
      if (connected.account.address !== contract.client_wallet || client.payer.address !== contract.client_wallet) throw new Error('Conecta la misma wallet de cliente que reclamó la invitación.');
      if (chainAgreement.state !== 0) throw new Error('Este acuerdo ya no está en estado Creado; consulta su estado actualizado en Devnet.');
      const [agreementAddress] = await findAgreementPda({ freelancer: contract.freelancer_wallet as Address, agreementId: BigInt(contract.contract_number) }, { programAddress: PROGRAM_ID as Address });
      const instruction = getAceptarAcuerdoInstruction({ client: client.payer, agreement: agreementAddress }, { programAddress: PROGRAM_ID as Address });
      const result = await client.sendTransaction([instruction]);
      const txSignature = String(result.context.signature);
      setSignature(txSignature);
      const verified = await waitForAgreement(client, contract, hash, 45_000, 1);
      if (!verified || verified.state !== 1) throw new Error(`La transacción ${txSignature} se envió, pero aún no pudimos confirmar Aceptado en la cadena. Espera unos segundos y actualiza.`);
      setChainAgreement(verified);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo aceptar el contrato en Devnet.');
    } finally {
      transactionLock.current = false;
      setChainBusy(false);
    }
  }

  async function confirmWallet() {
    if (!supabase || !contract) return;
    setConfirming(true); setError('');
    const { error: confirmError } = await supabase.rpc('confirm_contract_client_wallet', { p_contract_id: contract.id });
    if (confirmError) setError('No se pudo confirmar la wallet. Actualiza la migración y vuelve a intentar.');
    else setContract({ ...contract, status: 'wallet_confirmed', wallet_confirmed_at: new Date().toISOString() });
    setConfirming(false);
  }

  async function depositTranche() {
    if (transactionLock.current || !contract || !connected || !chainAgreement) return;
    transactionLock.current = true;
    setChainBusy(true); setError(''); setSignature('');
    try {
      if (chainReason !== 'verified') throw new Error('No está verificado el binario del programa desplegado en Devnet.');
      if (!PROGRAM_ID || !isAddress(PROGRAM_ID) || !MINT_ADDRESS || !isAddress(MINT_ADDRESS)) throw new Error('Falta configurar el programa o el token de prueba de Devnet.');
      if (connected.account.address !== contract.client_wallet || client.payer.address !== contract.client_wallet) throw new Error('Conecta la wallet cliente que aceptó este contrato.');
      if (chainAgreement.state !== 1) throw new Error('El acuerdo debe estar Aceptado antes de depositar.');
      if (contract.mint_address !== MINT_ADDRESS) throw new Error('El token de prueba no coincide con el guardado en el contrato.');
      const totalAmount = amountToBaseUnits(contract.terms.totalAmount);
      if (totalAmount === null || totalAmount <= 0n || totalAmount % 2n !== 0n) throw new Error('El monto total no se puede dividir en dos partes iguales.');
      const depositAmount = totalAmount / 2n;
      const clientAta = await findAssociatedTokenAddress(contract.client_wallet as Address, MINT_ADDRESS as Address);
      const tokenBalance = await readTokenAccountAmount(client, clientAta);
      setClientTokenBalance(tokenBalance);
      if (tokenBalance < depositAmount) {
        throw new Error(`La wallet cliente tiene ${formatTokenAmount(tokenBalance)} tokens de prueba y necesita ${formatTokenAmount(depositAmount)} para depositar el primer 50%.`);
      }
      const [agreementAddress] = await findAgreementPda(
        { freelancer: contract.freelancer_wallet as Address, agreementId: BigInt(contract.contract_number) },
        { programAddress: PROGRAM_ID as Address },
      );
      const instructions: Instruction[] = [];
      const { value: tokenAccountInfo } = await client.rpc.getAccountInfo(clientAta, { commitment: 'confirmed', encoding: 'base64' }).send();
      if (!tokenAccountInfo) instructions.push(createAssociatedTokenAccountInstruction(client.payer.address, clientAta, contract.client_wallet as Address, MINT_ADDRESS as Address));
      const depositInstruction = await getDepositarTramoInstructionAsync({
        client: client.payer,
        agreement: agreementAddress,
        mint: MINT_ADDRESS as Address,
      }, { programAddress: PROGRAM_ID as Address });
      instructions.push(depositInstruction);
      const result = await client.sendTransaction(instructions);
      const txSignature = String(result.context.signature);
      setSignature(txSignature);
      const verified = await waitForAgreement(client, contract, hash, 45_000, 2);
      if (!verified || verified.state !== 2 || verified.fundedAmount !== depositAmount) throw new Error(`La transacción ${txSignature} se envió, pero todavía no pudimos confirmar el depósito en Devnet. Espera unos segundos y actualiza.`);
      setChainAgreement(verified);
      setClientTokenBalance(tokenBalance - depositAmount);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo depositar el primer 50% en Devnet.');
    } finally {
      transactionLock.current = false;
      setChainBusy(false);
    }
  }

  async function advanceAction(index: number, action: 'deliver' | 'approve' | 'not_applicable') {
    if (transactionLock.current || !contract || !connected || !chainAgreement) return;
    transactionLock.current = true;
    setChainBusy(true); setError(''); setSignature('');
    try {
      if (chainReason !== 'verified') throw new Error('El programa de Devnet todavía no está verificado.');
      if (!PROGRAM_ID || !isAddress(PROGRAM_ID)) throw new Error('Falta configurar el programa de Devnet.');
      const expectedWallet = action === 'deliver' ? contract.freelancer_wallet : contract.client_wallet;
      if (!expectedWallet || connected.account.address !== expectedWallet || client.payer.address !== expectedWallet) {
        throw new Error(action === 'deliver' ? 'Conecta la wallet del freelancer de este contrato.' : 'Conecta la wallet del cliente de este contrato.');
      }
      const fresh = await readAgreement(client, contract, hash);
      if (!fresh || fresh.state !== 2) throw new Error('El acuerdo no está Fondeado en Devnet. Actualiza antes de continuar.');
      const advance = fresh.advances[index];
      if (!advance) throw new Error('El avance no existe en la cuenta del acuerdo.');
      const [agreementAddress] = await findAgreementPda(
        { freelancer: contract.freelancer_wallet as Address, agreementId: BigInt(contract.contract_number) },
        { programAddress: PROGRAM_ID as Address },
      );
      let instruction: Instruction;
      if (action === 'deliver') {
        const terms = contract.terms.advances[index];
        const quantity = Number(terms?.quantity);
        const previewFiles = advanceFiles.filter((file) => file.advance_index === index && file.kind === 'preview');
        const finalFiles = advanceFiles.filter((file) => file.advance_index === index && file.kind === 'final');
        if (!fileSchemaAvailable || !fileServiceAvailable) throw new Error('Próximamente: aplica la migración privada de archivos y configura el acceso server-only.');
        if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100 || previewFiles.length !== quantity || finalFiles.length !== quantity) {
          throw new Error(`Sube exactamente ${quantity} previews y ${quantity} archivos finales antes de registrar la entrega.`);
        }
        if (advance.state !== 0 || (advance.deliveryCount !== 0 && !(advance.deliveryCount === 1 && advance.notApplicableMarks === 1))) throw new Error('Este avance no está Pendiente o ya no admite otra entrega.');
        const deliveryHash = await deliveryHashForFiles(finalFiles.map(({ slot, sha256 }) => ({ slot, sha256 })), quantity);
        instruction = getEntregarAvanceInstruction({
          freelancer: client.payer,
          agreement: agreementAddress,
          advanceIndex: index,
          deliveryHash: Uint8Array.from(deliveryHash.match(/.{2}/g)!, (byte) => Number.parseInt(byte, 16)),
        }, { programAddress: PROGRAM_ID as Address });
      } else {
        if (advance.state !== 1) throw new Error('El avance debe estar Entregado en Devnet.');
        if (action === 'approve') {
          instruction = getAprobarAvanceInstruction({ client: client.payer, agreement: agreementAddress, advanceIndex: index }, { programAddress: PROGRAM_ID as Address });
        } else {
          const reason = notApplicableReasonDrafts[index]?.trim() ?? '';
          if (reason.length < 8) throw new Error('Describe qué criterio del contrato no cumple el avance.');
          if (advance.notApplicableMarks > 0) throw new Error('Este avance ya utilizó su marca de “no corresponde”.');
          instruction = getMarcarNoCorrespondeInstruction({ client: client.payer, agreement: agreementAddress, advanceIndex: index }, { programAddress: PROGRAM_ID as Address });
        }
      }
      const result = await client.sendTransaction([instruction]);
      const txSignature = String(result.context.signature);
      setSignature(txSignature);
      const verified = await waitForAdvance(client, contract, hash, 45_000, index, action, advance.deliveryCount, advance.notApplicableMarks);
      if (!verified) throw new Error(`La transacción ${txSignature} se envió, pero no pudimos confirmar el nuevo estado del avance. Revisa Devnet antes de reintentar.`);
      setChainAgreement(verified);
      if (action === 'not_applicable') {
        const reason = notApplicableReasonDrafts[index].trim();
        setNotApplicableReasonDrafts((current) => ({ ...current, [index]: '' }));
        if (!supabase || !profile) {
          setError(`La marca quedó confirmada en Devnet, pero no se guardó el criterio en Supabase. Transacción: ${txSignature}`);
        } else {
          const { error: logError } = await supabase.from('contract_messages').insert({
            contract_id: contract.id,
            author_user_id: profile.user_id,
            body: `Criterio no cumplido · avance ${index + 1}: ${reason} · transacción ${txSignature}`,
          });
          if (logError) setError(`La marca quedó confirmada en Devnet, pero no se guardó el criterio en Supabase. Transacción: ${txSignature}`);
        }
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'No se pudo actualizar el avance en Devnet.');
    } finally {
      transactionLock.current = false;
      setChainBusy(false);
    }
  }

  async function uploadAdvanceFiles(index: number, kind: 'preview' | 'final', selectedFiles: File[], replaceSlot?: number) {
    if (!contract || !profile || !supabase || fileBusy || selectedFiles.length === 0) return;
    setFileError('');
    if (!fileSchemaAvailable || !fileServiceAvailable) { setFileError('Próximamente: falta aplicar la migración privada de archivos o configurar el servidor.'); return; }
    if (profile.user_id !== contract.freelancer_user_id || connected?.account.address !== contract.freelancer_wallet) { setFileError('Conecta la wallet del freelancer de este contrato para subir archivos.'); return; }
    const terms = contract.terms.advances[index];
    const quantity = Number(terms?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) { setFileError('La cantidad de archivos de este contrato no está soportada.'); return; }
    const existingSlots = new Set(advanceFiles.filter((file) => file.advance_index === index && file.kind === kind).map((file) => file.slot));
    const slots = replaceSlot ? [replaceSlot] : Array.from({ length: quantity }, (_, slot) => slot + 1).filter((slot) => !existingSlots.has(slot)).slice(0, selectedFiles.length);
    if ((replaceSlot && selectedFiles.length !== 1) || slots.length !== selectedFiles.length) { setFileError(`Este avance requiere ${quantity} archivos ${kind === 'preview' ? 'de preview' : 'finales'}; ya no hay posiciones disponibles para los archivos seleccionados.`); return; }
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData.session?.access_token;
    if (!token) { setFileError('La sesión expiró. Vuelve a iniciar sesión.'); return; }
    setFileBusy(true);
    try {
      for (const [fileIndex, file] of selectedFiles.entries()) {
        const validationError = validateProjectFileDescriptor(file, terms.formats, MAX_PROJECT_FILE_BYTES);
        if (validationError) throw new Error(validationError);
        const format = projectFileFormat(file.name, terms.formats);
        if (!format || !hasExpectedFileSignature(format, new Uint8Array(await file.arrayBuffer()))) throw new Error(`El contenido de “${file.name}” no coincide con el formato declarado.`);
        const body = new FormData();
        body.set('file', file);
        body.set('kind', kind);
        body.set('slot', String(slots[fileIndex]));
        const response = await fetch(`/api/contracts/${contract.id}/advances/${index}/files`, {
          method: 'POST', headers: { Authorization: `Bearer ${token}` }, body,
        });
        const result = await response.json() as { error?: string; file?: AdvanceFileRow };
        if (!response.ok || !result.file) throw new Error(result.error ?? 'No se pudo subir el archivo privado.');
        const saved = { ...result.file, size_bytes: Number(result.file.size_bytes) };
        setAdvanceFiles((current) => [...current.filter((item) => !(item.advance_index === index && item.kind === kind && item.slot === saved.slot)), saved]);
      }
    } catch (cause) {
      setFileError(cause instanceof Error ? cause.message : 'No se pudo validar o subir el archivo.');
    } finally {
      setFileBusy(false);
    }
  }

  function handleAdvanceDrop(event: DragEvent<HTMLElement>, index: number, kind: 'preview' | 'final') {
    event.preventDefault();
    void uploadAdvanceFiles(index, kind, Array.from(event.dataTransfer.files));
  }

  function handleAdvanceFileSelection(event: ChangeEvent<HTMLInputElement>, index: number, kind: 'preview' | 'final', slot?: number) {
    const selected = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = '';
    void uploadAdvanceFiles(index, kind, selected, slot);
  }

  async function downloadFinalFile(index: number, slot: number) {
    if (!supabase || !contract || !chainAgreement || chainAgreement.advances[index]?.state !== 2) return;
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    if (!token) { setFileError('La sesión expiró. Vuelve a iniciar sesión.'); return; }
    const key = `${index}-${slot}`;
    setDownloadBusy(key); setFileError('');
    try {
      const response = await fetch(`/api/contracts/${contract.id}/advances/${index}/final/${slot}`, { headers: { Authorization: `Bearer ${token}` }, cache: 'no-store' });
      const result = await response.json() as { error?: string; signedUrl?: string };
      if (!response.ok || !result.signedUrl) throw new Error(result.error ?? 'El servidor no autorizó la descarga.');
      window.location.assign(result.signedUrl);
    } catch (cause) {
      setFileError(cause instanceof Error ? cause.message : 'No se pudo descargar el archivo final.');
    } finally {
      setDownloadBusy(null);
    }
  }

  async function sendMessage(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || !contract || !profile || !messageDraft.trim() || messageBusy) return;
    setMessageBusy(true);
    const { data, error: messageError } = await supabase.from('contract_messages')
      .insert({ contract_id: contract.id, author_user_id: profile.user_id, body: messageDraft.trim() })
      .select('id, author_user_id, body, created_at').single();
    if (messageError) setError('No se pudo guardar el comentario. Aplica la migración de mensajes y vuelve a intentarlo.');
    else if (data) { setMessages((current) => [...current, data as ContractMessage]); setMessageDraft(''); }
    setMessageBusy(false);
  }

  if (loading) return <div className="auth-card auth-empty">Cargando el contrato…</div>;
  if (!contract) return <section className="auth-card workspace-card"><h1>Contrato no disponible</h1>{error && <div className="auth-message auth-message-error" role="alert"><p>{error}</p></div>}<Link className="button button-secondary workspace-primary-link" href="/contratos">Volver al historial</Link></section>;

  const isFreelancer = profile?.user_id === contract.freelancer_user_id;
  const isClient = profile?.user_id === contract.client_user_id;
  const total = contract.terms?.totalAmount ?? '—';
  const deposited = Number(total) / 2;
  const advanceAmount = contract.terms?.advanceCount ? deposited / contract.terms.advanceCount : 0;
  const visibleStatus = chainAgreement
    ? (['published', 'accepted', 'funded', 'paused', 'disputed', 'closed'][chainAgreement.state] ?? 'published')
    : contract.status;
  const firstUnapprovedIndex = chainAgreement?.advances.findIndex((advance) => advance.state !== 2) ?? -1;
  const pendingAdvanceIndex = firstUnapprovedIndex >= 0 && chainAgreement?.advances[firstUnapprovedIndex]?.state === 0 ? firstUnapprovedIndex : -1;
  const deliveredAdvanceIndex = chainAgreement?.advances.findIndex((advance) => advance.state === 1) ?? -1;
  const actionableAdvanceIndex = isFreelancer ? pendingAdvanceIndex : isClient ? deliveredAdvanceIndex : -1;
  const nextActionText = getNextActionText(isFreelancer, isClient, contract.status, chainAgreement, pendingAdvanceIndex, deliveredAdvanceIndex);

  const mainAction = isFreelancer && contract.status === 'client_claimed'
    ? { label: confirming ? 'Guardando…' : 'Confirmar wallet del cliente', disabled: confirming, run: () => void confirmWallet() }
    : isFreelancer && contract.status === 'wallet_confirmed' && !chainAgreement
      ? { label: 'Publicar contrato', disabled: chainBusy || chainReason !== 'verified' || !hash || connected?.account.address !== contract.freelancer_wallet, run: () => void publishOnChain() }
      : isClient && chainAgreement?.state === 0
        ? { label: chainReason === 'verified' ? 'Aceptar contrato' : 'Próximamente', disabled: chainBusy || chainReason !== 'verified' || connected?.account.address !== contract.client_wallet, run: () => void acceptOnChain() }
        : isClient && chainAgreement?.state === 1
          ? { label: chainReason === 'verified' ? 'Depositar primer 50%' : 'Próximamente', disabled: chainBusy || chainReason !== 'verified' || connected?.account.address !== contract.client_wallet, run: () => void depositTranche() }
          : isFreelancer && chainAgreement?.state === 2 && actionableAdvanceIndex >= 0
            ? { label: chainReason === 'verified' && fileSchemaAvailable && fileServiceAvailable ? `Registrar entrega · avance ${actionableAdvanceIndex + 1}` : 'Próximamente', disabled: chainBusy || chainReason !== 'verified' || !fileSchemaAvailable || !fileServiceAvailable || connected?.account.address !== contract.freelancer_wallet || !hasCompleteFileSet(advanceFiles, actionableAdvanceIndex, Number(contract.terms.advances[actionableAdvanceIndex]?.quantity)), run: () => void advanceAction(actionableAdvanceIndex, 'deliver') }
            : isClient && chainAgreement?.state === 2 && actionableAdvanceIndex >= 0
              ? { label: chainReason === 'verified' ? `Aprobar avance ${actionableAdvanceIndex + 1}` : 'Próximamente', disabled: chainBusy || chainReason !== 'verified' || connected?.account.address !== contract.client_wallet, run: () => void advanceAction(actionableAdvanceIndex, 'approve') }
          : null;

  return <section className="auth-card workspace-card project-contract">
    <div className="project-flow">
    <div className="project-sticky-summary"><div className="auth-title-row"><div><p className="eyebrow auth-eyebrow">CONTRATO #{contract.contract_number}</p><h1>{contract.title}</h1></div><span className="status-pill">{STATUS[visibleStatus] ?? 'Pendiente'}</span></div><p className="sync-indicator" role="status">{syncState === 'live' ? '● Conectado: los cambios se comparten en vivo' : syncState === 'connecting' ? 'Conectando con la otra parte…' : 'Sin conexión en vivo; actualiza para ver cambios recientes.'}</p><p className="next-action">{nextActionText}</p><div className="money-summary"><div><span>Depositado</span><strong>{chainAgreement?.fundedAmount ? formatTokenAmount(chainAgreement.fundedAmount) : '0 USDC'}</strong></div><div><span>Aprobado</span><strong>{chainAgreement?.claimableAmount ? formatTokenAmount(chainAgreement.claimableAmount) : '0 USDC'}</strong></div><div><span>Retirado</span><strong>{chainAgreement?.withdrawnAmount ? formatTokenAmount(chainAgreement.withdrawnAmount) : '0 USDC'}</strong></div><div><span>Pendiente</span><strong>{chainAgreement?.fundedAmount ? formatTokenAmount(chainAgreement.fundedAmount - (chainAgreement.withdrawnAmount ?? 0n) - (chainAgreement.claimableAmount ?? 0n)) : '0 USDC'}</strong></div></div><p className="deadline-note">Total: {total} USDC · plazo de entrega: {contract.terms.deliveryDays ?? '—'} días · revisión: {contract.terms.reviewWindowSeconds ?? '—'} segundos</p></div>
    <div className="project-content">

    {error && <div className="auth-message auth-message-error" role="alert"><p>{error}</p></div>}
    {fileError && <div className="auth-message auth-message-error" role="alert"><p>{fileError}</p></div>}
    <details className="contract-document" open><summary>Texto del contrato</summary><div><p>{contract.description}</p><div className="terms-row"><span>Depósito previsto</span><strong>{deposited} USDC de prueba · 1 tramo</strong></div><div className="terms-row"><span>Avances</span><strong>{contract.terms.advanceCount} · {advanceAmount} USDC cada uno</strong></div><div className="terms-row"><span>Plazo de revisión</span><strong>{contract.terms.reviewWindowSeconds} segundos</strong></div><div className="terms-row"><span>Entrega total</span><strong>{contract.terms.deliveryDays} días (condición del contrato)</strong></div>{contract.terms.advances?.map((advance, index) => <article className="preview-advance" key={index}><h2>Avance {index + 1}</h2><p><strong>Entregables:</strong> {advance.deliverables}</p><p><strong>Criterios:</strong> {advance.acceptanceCriteria}</p><p><strong>Cantidad y formato:</strong> {advance.quantity} · {advance.formats.join(', ')}</p><p><strong>Plazo:</strong> {advance.dueDays} días desde el inicio</p></article>)}<p><strong>Cambios incluidos:</strong> {contract.terms.includedChanges}</p><p><strong>Licencias:</strong> {contract.terms.licenseTerms}</p><p><strong>Si el cliente no responde:</strong> {contract.terms.noResponseConsequence}</p><p><strong>Si no se entrega:</strong> {contract.terms.noDeliveryConsequence}</p></div></details>

    <section className="wallets-panel"><h2>Partes del acuerdo</h2><div><span className="field-label">FREELANCER</span><code>{contract.freelancer_wallet}</code></div><div><span className="field-label">CLIENTE</span><code>{contract.client_wallet ?? 'Todavía no vinculada'}</code></div><div><span className="field-label">MEDIADOR ASIGNADO</span><code>{contract.mediator_wallet}</code></div></section>

    {isFreelancer && contract.status === 'client_claimed' && <div className="notice"><strong>Confirma la wallet del cliente</strong><p>La invitación vinculó esta cuenta: {contract.client_wallet}. Confirma que es el cliente previsto; después los términos quedarán listos para publicar con su hash.</p><button className="button button-primary" disabled={confirming} onClick={() => void confirmWallet()}>{confirming ? 'Guardando confirmación…' : 'Confirmar wallet del cliente'}</button></div>}
    {contract.status === 'wallet_confirmed' && <div className="hash-panel"><span className="field-label">SHA-256 DEL CONTRATO</span><code>{hash || 'Calculando…'}</code><p>{chainAgreement ? chainAgreement.contractHash === hash ? 'Hash verificado: el contenido coincide con el contrato registrado en Solana.' : 'No coincide el hash. No continúes; el contenido guardado no es el que se publicó.' : 'El hash se calcula con los términos y las wallets confirmadas.'}</p></div>}

    {isFreelancer && contract.status === 'wallet_confirmed' && !chainAgreement && <div className="notice"><strong>Publica el contrato inmutable</strong><p>{chainReason === 'verified' ? 'La versión del programa está verificada. La wallet del freelancer firmará en Phantom o Solflare y pagará la comisión de red y la creación de la cuenta.' : getProgramStatusMessage(chainReason)}</p><button className="button button-primary" disabled={chainBusy || chainReason !== 'verified' || !hash || connected?.account.address !== contract.freelancer_wallet} onClick={() => void publishOnChain()}>{chainBusy ? 'Esperando confirmación de la wallet…' : 'Publicar contrato en Solana'}</button>{chainReason !== 'verified' && <button className="button button-secondary" type="button" onClick={() => { setChainReason('checking'); setStatusRetry((value) => value + 1); }}>Volver a comprobar</button>}{!connected && <p>Conecta la wallet del freelancer para publicar.</p>}{connected && connected.account.address !== contract.freelancer_wallet && <p>Selecciona en tu wallet la cuenta freelancer {contract.freelancer_wallet}.</p>}</div>}
    {isClient && contract.status === 'wallet_confirmed' && !chainAgreement && <div className="notice"><strong>Esperando publicación del freelancer</strong><p>El enlace te dio acceso al contrato. Cuando el freelancer lo publique, verificaremos automáticamente el hash en Devnet y aparecerá aquí el botón para aceptar.</p></div>}
    {isClient && chainAgreement?.state === 0 && <div className="notice"><strong>Contrato publicado · hash verificado</strong><p>Leíste el texto asociado al SHA-256 que quedó registrado en la cuenta del acuerdo. Acepta para cambiar el estado en Devnet; aún no mueve tokens.</p><button className="button button-primary" disabled={chainBusy || chainReason !== 'verified' || connected?.account.address !== contract.client_wallet} onClick={() => void acceptOnChain()}>{chainBusy ? 'Esperando confirmación de la wallet…' : 'Aceptar contrato'}</button>{!connected && <p>Conecta la wallet del cliente que reclamó la invitación.</p>}{connected && connected.account.address !== contract.client_wallet && <p>Selecciona la cuenta cliente {contract.client_wallet} para aceptar.</p>}</div>}
    {chainAgreement?.state === 1 && <div className="notice success"><strong>Aceptado en Devnet</strong><p>La aceptación quedó confirmada en la cuenta del programa. Ambas partes ven el mismo estado.</p></div>}
    {isClient && chainAgreement?.state === 1 && chainReason !== 'verified' && <ChainComingSoon label="Depositar el primer 50%" reason={chainReason} />}
    {visibleStatus === 'funded' && <div className="auth-message"><p>La cuenta del acuerdo muestra el tramo fondeado en Devnet.</p></div>}
    {signature && <div className="auth-message" role="status"><p>Transacción enviada. Puedes revisar su confirmación en <a href={`https://explorer.solana.com/tx/${signature}?cluster=devnet`} target="_blank" rel="noreferrer">Solana Explorer</a>.</p></div>}
    <section className="project-advances"><h2>Avances del proyecto</h2>{contract.terms.advances?.map((advance, index) => {
      const onChain = chainAgreement?.advances[index];
      const selected = index === actionableAdvanceIndex;
      const expectedFileCount = Number(advance.quantity);
      const previewFiles = advanceFiles.filter((file) => file.advance_index === index && file.kind === 'preview').sort((a, b) => a.slot - b.slot);
      const finalFiles = advanceFiles.filter((file) => file.advance_index === index && file.kind === 'final').sort((a, b) => a.slot - b.slot);
      const stateLabel = onChain ? ['Pendiente', 'Entregado', 'Aprobado'][onChain.state] ?? 'Estado desconocido' : 'Próximamente';
      return <article className="project-advance" key={index}>
        <div className="advance-heading"><h3>Avance {index + 1}</h3><span className="status-pill">{stateLabel}</span></div>
        <p><strong>Entregables:</strong> {advance.deliverables}</p><p><strong>Criterios de aceptación:</strong> {advance.acceptanceCriteria}</p>
        <p><strong>Formato y cantidad:</strong> {advance.quantity} · {advance.formats.join(', ')}</p><p><strong>Plazo:</strong> {advance.dueDays} días · <strong>Pago al aprobar:</strong> {advanceAmount} USDC</p>
        {onChain?.state === 1 && <><p><strong>Entregado:</strong> {new Date(Number(onChain.deliveredAt) * 1000).toLocaleString()} · <strong>SHA-256:</strong> <code className="advance-hash">{Array.from(onChain.deliveryHash, (byte) => byte.toString(16).padStart(2, '0')).join('')}</code></p>{onChain.notApplicableMarks > 0 && <p>La marca “no corresponde” ya fue utilizada en este avance.</p>}</>}
        {isFreelancer && chainAgreement?.state === 2 && onChain?.state === 0 && selected && <section className="advance-file-panel"><h4>Entrega privada · {previewFiles.length}/{expectedFileCount} previews · {finalFiles.length}/{expectedFileCount} finales</h4>
          {(!fileSchemaAvailable || !fileServiceAvailable) ? <div className="chain-coming-soon"><div><strong>Archivos privados</strong><span>{!fileSchemaAvailable ? 'Falta aplicar la migración privada de archivos en Supabase.' : 'Falta configurar SUPABASE_SERVICE_ROLE_KEY solo en el servidor.'}</span></div><button className="button button-secondary" type="button" disabled>Próximamente</button></div> : <>
            <div className="file-drop-grid">{(['preview', 'final'] as const).map((kind) => <label key={kind} className="file-dropzone" onDragOver={(event) => event.preventDefault()} onDrop={(event) => handleAdvanceDrop(event, index, kind)}><strong>{kind === 'preview' ? 'Arrastra previews aquí' : 'Arrastra archivos finales aquí'}</strong><span>o toca para seleccionar · formatos: {advance.formats.join(', ')} · máximo 25 MB por archivo</span><input type="file" multiple accept={getAcceptAttribute(advance.formats)} disabled={fileBusy} onChange={(event) => handleAdvanceFileSelection(event, index, kind)} /></label>)}</div>
            {(['preview', 'final'] as const).map((kind) => { const items = kind === 'preview' ? previewFiles : finalFiles; return <div className="advance-file-list" key={kind}><strong>{kind === 'preview' ? 'Previews privados' : 'Archivos finales bloqueados hasta aprobación'}</strong>{items.map((file) => <div className="advance-file-row" key={file.id}><span>Archivo {file.slot} · {formatFileSize(file.size_bytes)} · SHA-256 {file.sha256.slice(0, 12)}…</span>{kind === 'preview' && previewUrls[file.id] && <PreviewLink file={file} href={previewUrls[file.id]} />}{kind === 'final' && isClient && onChain?.state === 2 && <button className="button button-secondary" type="button" disabled={downloadBusy === `${index}-${file.slot}`} onClick={() => void downloadFinalFile(index, file.slot)}>{downloadBusy === `${index}-${file.slot}` ? 'Preparando descarga…' : `Descargar final ${file.slot}`}</button>}{isFreelancer && chainAgreement?.state === 2 && onChain?.state === 0 && <label className="file-replace">Reemplazar<input type="file" accept={getAcceptAttribute(advance.formats)} disabled={fileBusy} onChange={(event) => handleAdvanceFileSelection(event, index, kind, file.slot)} /></label>}</div>)}</div>; })}
          </>}
          {fileBusy && <p className="muted-copy">Validando y subiendo archivo privado…</p>}
        </section>}
        {isClient && previewFiles.length > 0 && <section className="advance-file-list"><strong>Previews del freelancer</strong>{previewFiles.map((file) => <div className="advance-file-row" key={file.id}><span>Preview {file.slot} · {formatFileSize(file.size_bytes)} · SHA-256 {file.sha256.slice(0, 12)}…</span>{previewUrls[file.id] ? <PreviewLink file={file} href={previewUrls[file.id]} /> : <span className="muted-copy">Creando enlace temporal…</span>}</div>)}</section>}
        {isClient && finalFiles.length > 0 && onChain?.state !== 2 && <p className="muted-copy">El archivo final está privado y permanece bloqueado hasta que este avance aparezca Aprobado en Devnet.</p>}
        {isClient && onChain?.state === 2 && finalFiles.length > 0 && <section className="advance-file-list"><strong>Archivos finales aprobados</strong>{finalFiles.map((file) => <div className="advance-file-row" key={file.id}><span>Final {file.slot} · {formatFileSize(file.size_bytes)} · SHA-256 {file.sha256.slice(0, 12)}…</span><button className="button button-secondary" type="button" disabled={downloadBusy === `${index}-${file.slot}`} onClick={() => void downloadFinalFile(index, file.slot)}>{downloadBusy === `${index}-${file.slot}` ? 'Preparando descarga…' : `Descargar final ${file.slot}`}</button></div>)}</section>}
        {isClient && chainAgreement?.state === 2 && onChain?.state === 1 && selected && <div className="advance-action-fields"><label htmlFor={`not-applicable-${index}`}>Si no corresponde, indica qué criterio del contrato incumple</label><textarea id={`not-applicable-${index}`} maxLength={1000} value={notApplicableReasonDrafts[index] ?? ''} onChange={(event) => setNotApplicableReasonDrafts((current) => ({ ...current, [index]: event.target.value }))} /><button className="button button-secondary" type="button" disabled={chainBusy || chainReason !== 'verified' || (notApplicableReasonDrafts[index]?.trim().length ?? 0) < 8 || onChain.notApplicableMarks > 0 || connected?.account.address !== contract.client_wallet} onClick={() => void advanceAction(index, 'not_applicable')}>Marcar “no corresponde”</button></div>}
        {!onChain && <p className="muted-copy">El estado y las acciones del avance aparecerán cuando el acuerdo esté fondeado en Devnet.</p>}
        {onChain && !selected && onChain.state !== 2 && <p className="muted-copy">Espera a que se complete el paso anterior para actuar en este avance.</p>}
        {chainReason !== 'verified' && chainAgreement?.state === 2 && <p className="muted-copy">Acciones deshabilitadas: {getProgramStatusMessage(chainReason)}</p>}
      </article>;
    })}</section>
    <section className="project-chat"><h2>Actualizaciones y comentarios</h2><div className="message-list" aria-live="polite">{messages.length === 0 ? <p className="muted-copy">Aún no hay mensajes en este espacio.</p> : messages.map((message) => <article className={`chat-message ${message.author_user_id === profile?.user_id ? 'chat-message-mine' : ''}`} key={message.id}><p>{message.body}</p><time dateTime={message.created_at}>{new Date(message.created_at).toLocaleString()}</time></article>)}</div><form className="message-form" onSubmit={(event) => void sendMessage(event)}><label className="sr-only" htmlFor="project-message">Escribe una actualización o comentario</label><textarea id="project-message" value={messageDraft} onChange={(event) => setMessageDraft(event.target.value)} maxLength={4000} placeholder="Escribe una actualización o comentario…" /><button className="button button-secondary" disabled={messageBusy || !messageDraft.trim()}>{messageBusy ? 'Guardando…' : 'Enviar mensaje'}</button></form></section>
    {!isFreelancer && !isClient && <div className="auth-message auth-message-error" role="alert"><p>Tu perfil no aparece como una de las partes de este contrato.</p></div>}
    <Link className="text-button workspace-back" href="/contratos">Volver a mis contratos</Link>
    </div><aside className="project-side-panel"><span className="field-label">RESUMEN DEL PROYECTO</span><strong>Contrato #{contract.contract_number}</strong><span className="status-pill">{STATUS[visibleStatus] ?? 'Pendiente'}</span><div className="side-money"><span>Total <b>{total} USDC</b></span><span>Depositado <b>{chainAgreement?.fundedAmount ? formatTokenAmount(chainAgreement.fundedAmount) : '0 USDC'}</b></span><span>Aprobado <b>{chainAgreement?.claimableAmount ? formatTokenAmount(chainAgreement.claimableAmount) : '0 USDC'}</b></span><span>Retirado <b>{chainAgreement?.withdrawnAmount ? formatTokenAmount(chainAgreement.withdrawnAmount) : '0 USDC'}</b></span><span>Pendiente <b>{chainAgreement?.fundedAmount ? formatTokenAmount(chainAgreement.fundedAmount - (chainAgreement.withdrawnAmount ?? 0n) - (chainAgreement.claimableAmount ?? 0n)) : '0 USDC'}</b></span></div><span className="side-deadline">Plazo: {contract.terms.deliveryDays ?? '—'} días</span>{mainAction ? <button className="button button-primary" disabled={mainAction.disabled} onClick={mainAction.run}>{mainAction.label}</button> : <button className="button button-secondary" disabled>Próximamente</button>}</aside>
    </div>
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

function getProgramStatusMessage(reason: string): string {
  if (reason.startsWith('app_status_http_error:')) {
    const status = reason.slice('app_status_http_error:'.length);
    return `La ruta de estado de esta web respondió HTTP ${status}. Revisa el despliegue de producción en Vercel.`;
  }
  switch (reason) {
    case 'checking': return 'Consultando el programa y su binario en Devnet…';
    case 'missing_expected_hash': return 'El servidor no recibió DEVNET_PROGRAM_SHA256. En local agrégala a web/.env.local y reinicia Next.js; en Vercel agrégala como variable de entorno y vuelve a desplegar.';
    case 'binary_mismatch': return 'El hash del programa activo no coincide con DEVNET_PROGRAM_SHA256. Verifica que copiaste el hash del binario descargado desde Devnet.';
    case 'program_not_deployed': return 'No se encontró un programa ejecutable en la dirección configurada. Revisa NEXT_PUBLIC_PROGRAM_ID y la red Devnet.';
    case 'unsupported_loader': return 'La cuenta del programa usa un loader que esta verificación no reconoce.';
    case 'program_data_missing': return 'No se pudo encontrar la cuenta ProgramData del programa. Intenta comprobar de nuevo.';
    case 'invalid_program_data': return 'La cuenta ProgramData no tiene el formato esperado. Revisa que NEXT_PUBLIC_PROGRAM_ID sea el programa Anchor desplegado.';
    case 'rpc_timeout': return 'La consulta a Devnet tardó más de 12 segundos. Comprueba tu conexión y vuelve a intentarlo.';
    case 'rpc_rate_limited': return 'El RPC público de Devnet está limitando consultas. Espera un momento o configura otro RPC de Devnet.';
    case 'rpc_encoding_error': return 'El RPC rechazó el formato de lectura Base64. Comprueba que la web esté actualizada y vuelve a intentar.';
    case 'rpc_url_invalid': return 'NEXT_PUBLIC_SOLANA_RPC_URL no es una URL HTTPS válida.';
    case 'rpc_url_mismatch': return 'La URL RPC compilada en la web no coincide con la URL configurada en el servidor. Actualiza ambas y vuelve a desplegar.';
    case 'rpc_network_error': return 'El navegador no pudo conectar con el RPC. Revisa el endpoint y el acceso de red.';
    case 'rpc_auth_error': return 'El proveedor RPC rechazó la solicitud (401/403). Revisa la URL y sus permisos.';
    case 'rpc_endpoint_not_found': return 'El proveedor RPC respondió 404. Revisa la URL del endpoint.';
    case 'rpc_http_error': return 'El proveedor RPC respondió con un error HTTP. Comprueba su disponibilidad.';
    case 'rpc_invalid_response': return 'El proveedor RPC devolvió una respuesta con formato inesperado.';
    case 'rpc_json_error': return 'El RPC devolvió un error JSON-RPC. Comprueba que el endpoint sea de Solana Devnet.';
    case 'rpc_read_error': return 'El RPC respondió, pero el navegador no pudo verificar los datos del programa. Vuelve a comprobar en unos segundos.';
    case 'app_status_unavailable': return 'No se pudo consultar la ruta de estado de esta web en Vercel. Comprueba que producción tenga el último despliegue de main.';
    case 'app_status_http_error': return 'La ruta de estado de esta web respondió con un error HTTP. Revisa el despliegue de producción en Vercel.';
    case 'agreement_read_error': return 'El programa se verificó, pero no se pudo leer el acuerdo en Devnet. Revisa el número del contrato y vuelve a intentarlo.';
    case 'rpc_unavailable': return 'El navegador no pudo consultar el RPC de Devnet. Revisa NEXT_PUBLIC_SOLANA_RPC_URL y vuelve a intentarlo.';
    default: return 'No se pudo verificar el programa de Devnet. Vuelve a comprobarlo.';
  }
}

type ChainAdvanceView = { state: number; deliveryHash: Uint8Array; deliveredAt: bigint; deliveryCount: number; notApplicableMarks: number; withdrawn: boolean };
type ChainAgreementView = { state: number; contractHash: string; address: Address; fundedAmount: bigint; claimableAmount: bigint; withdrawnAmount: bigint; advances: ChainAdvanceView[] };

type RpcAccountValue = { data: [string, 'base64']; executable: boolean; owner: string } | null;
type RpcAccountResult = { result?: { value: RpcAccountValue }; error?: { code?: number } };

async function verifyDeployedProgram(rpcUrl: string, programAddress: string, expectedHash: string, signal: AbortSignal): Promise<string> {
  if (!isAddress(programAddress)) return 'program_not_deployed';
  if (!/^[0-9a-f]{64}$/i.test(expectedHash)) return 'missing_expected_hash';
  try {
    const parsedUrl = new URL(rpcUrl);
    if (parsedUrl.protocol !== 'https:' && parsedUrl.hostname !== 'localhost') return 'rpc_url_invalid';
  } catch {
    return 'rpc_url_invalid';
  }
  try {
    const readAccount = async (address: string) => {
      let response: Response;
      try {
        response = await fetch(rpcUrl, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          cache: 'no-store',
          signal,
          body: JSON.stringify({ jsonrpc: '2.0', id: '4ume-binary-check', method: 'getAccountInfo', params: [address, { commitment: 'finalized', encoding: 'base64' }] }),
        });
      } catch (cause) {
        if (cause instanceof Error && cause.name === 'AbortError') throw cause;
        throw new Error('rpc_network_error');
      }
      if (!response.ok) throw new Error(response.status === 429 ? 'rpc_rate_limited' : response.status === 401 || response.status === 403 ? 'rpc_auth_error' : response.status === 404 ? 'rpc_endpoint_not_found' : 'rpc_http_error');
      let result: RpcAccountResult;
      try {
        result = await response.json() as RpcAccountResult;
      } catch {
        throw new Error('rpc_invalid_response');
      }
      if (result.error) throw new Error(result.error.code === -32600 ? 'rpc_encoding_error' : 'rpc_json_error');
      const value = result.result?.value ?? null;
      if (value && (!Array.isArray(value.data) || value.data[1] !== 'base64')) throw new Error('rpc_invalid_response');
      return value;
    };
    const program = await readAccount(programAddress);
    if (!program?.executable || program.owner !== UPGRADEABLE_LOADER) return 'program_not_deployed';
    const programBytes = Uint8Array.from(atob(program.data[0]), (character) => character.charCodeAt(0));
    if (readU32(programBytes, 0) !== 2 || programBytes.length < 36) return 'unsupported_loader';
    const programDataAddress = getAddressDecoder().decode(programBytes.subarray(4, 36));
    const programData = await readAccount(programDataAddress);
    if (!programData || programData.owner !== UPGRADEABLE_LOADER) return 'program_data_missing';
    const data = Uint8Array.from(atob(programData.data[0]), (character) => character.charCodeAt(0));
    if (readU32(data, 0) !== 3 || data.length < 13) return 'invalid_program_data';
    const executableOffset = data[12] === 1 ? 45 : data[12] === 0 ? 13 : -1;
    if (executableOffset < 0 || data.length <= executableOffset) return 'invalid_program_data';
    const digest = new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', data.subarray(executableOffset)));
    const actualHash = Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return actualHash === expectedHash.toLowerCase() ? 'verified' : 'binary_mismatch';
  } catch (cause) {
    if (cause instanceof Error && cause.name === 'AbortError') return 'rpc_timeout';
    if (cause instanceof Error && cause.message === 'rpc_rate_limited') return 'rpc_rate_limited';
    if (cause instanceof Error && cause.message === 'rpc_encoding_error') return 'rpc_encoding_error';
    if (cause instanceof Error && ['rpc_network_error', 'rpc_auth_error', 'rpc_endpoint_not_found', 'rpc_http_error', 'rpc_invalid_response', 'rpc_json_error'].includes(cause.message)) return cause.message;
    return 'rpc_read_error';
  }
}

function readU32(bytes: Uint8Array, offset: number): number {
  if (bytes.length < offset + 4) return -1;
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true);
}

async function readAgreement(client: AppClient, contract: ContractRow, expectedHash: string): Promise<ChainAgreementView | null> {
  if (!PROGRAM_ID || !isAddress(PROGRAM_ID) || !contract.client_wallet || !contract.contract_number || !/^[0-9a-f]{64}$/.test(expectedHash)) return null;
  const [agreementAddress] = await findAgreementPda(
    { freelancer: contract.freelancer_wallet as Address, agreementId: BigInt(contract.contract_number) },
    { programAddress: PROGRAM_ID as Address },
  );
  const { value } = await client.rpc.getAccountInfo(agreementAddress, { commitment: 'confirmed', encoding: 'base64' }).send();
  if (!value) return null;
  if (value.owner !== PROGRAM_ID) throw new Error('La cuenta encontrada no pertenece al programa configurado. El contrato no se puede verificar.');
  const account = await fetchAgreement(client.rpc, agreementAddress, { commitment: 'confirmed' });
  const data = account.data;
  const actualHash = Array.from(data.contractHash, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const expectedAmount = amountToBaseUnits(contract.terms.totalAmount);
  const mismatches: string[] = [];
  if (data.freelancer !== contract.freelancer_wallet) mismatches.push('wallet freelancer');
  if (data.client !== contract.client_wallet) mismatches.push('wallet cliente');
  if (data.mediator !== contract.mediator_wallet) mismatches.push('wallet mediador');
  if (data.mint !== contract.mint_address) mismatches.push('mint');
  if (data.agreementId !== BigInt(contract.contract_number)) mismatches.push('número de contrato');
  if (data.advanceCount !== contract.terms.advanceCount) mismatches.push('número de avances');
  if (data.reviewWindowSeconds !== BigInt(contract.terms.reviewWindowSeconds)) mismatches.push('plazo de revisión');
  if (expectedAmount === null || data.totalAmount !== expectedAmount) mismatches.push('monto total');
  if (actualHash !== expectedHash) mismatches.push('hash del contrato');
  if (mismatches.length) {
    throw new Error(`El acuerdo de Devnet ya existe, pero no coincide en: ${mismatches.join(', ')}. No aceptes ni publiques otra transacción; revisa ese contrato o crea uno nuevo.`);
  }
  return {
    state: Number(data.state), contractHash: actualHash, address: agreementAddress,
    fundedAmount: data.fundedAmount, claimableAmount: data.claimableAmount, withdrawnAmount: data.withdrawnAmount,
    advances: data.advances.map((advance) => ({
      state: Number(advance.state), deliveryHash: Uint8Array.from(advance.deliveryHash), deliveredAt: advance.deliveredAt,
      deliveryCount: advance.deliveryCount, notApplicableMarks: advance.notApplicableMarks, withdrawn: advance.withdrawn,
    })),
  };
}

async function waitForAgreement(client: AppClient, contract: ContractRow, hash: string, timeoutMs: number, desiredState: number): Promise<ChainAgreementView | null> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const agreement = await readAgreement(client, contract, hash);
    if (agreement?.state === desiredState) return agreement;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  return null;
}

async function waitForAdvance(
  client: AppClient,
  contract: ContractRow,
  hash: string,
  timeoutMs: number,
  index: number,
  action: 'deliver' | 'approve' | 'not_applicable',
  previousDeliveryCount: number,
  previousNotApplicableMarks: number,
): Promise<ChainAgreementView | null> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const agreement = await readAgreement(client, contract, hash);
    const advance = agreement?.advances[index];
    const confirmed = action === 'deliver'
      ? advance?.state === 1 && advance.deliveryCount === previousDeliveryCount + 1
      : action === 'approve'
        ? advance?.state === 2
        : advance?.state === 0 && advance.notApplicableMarks === previousNotApplicableMarks + 1;
    if (agreement && confirmed) return agreement;
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  return null;
}

async function findAssociatedTokenAddress(owner: Address, mint: Address): Promise<Address> {
  const [address] = await getProgramDerivedAddress({
    programAddress: ASSOCIATED_TOKEN_PROGRAM_ID,
    seeds: [getAddressEncoder().encode(owner), getAddressEncoder().encode(TOKEN_PROGRAM_ID), getAddressEncoder().encode(mint)],
  });
  return address;
}

async function readTokenAccountAmount(client: AppClient, address: Address): Promise<bigint> {
  const { value } = await client.rpc.getAccountInfo(address, { commitment: 'confirmed', encoding: 'base64' }).send();
  if (!value) return 0n;
  const bytes = Uint8Array.from(atob(value.data[0]), (character) => character.charCodeAt(0));
  if (bytes.length < 72 || value.owner !== TOKEN_PROGRAM_ID) throw new Error('La cuenta de tokens cliente no es válida.');
  let amount = 0n;
  for (let index = 7; index >= 0; index -= 1) amount = (amount << 8n) | BigInt(bytes[64 + index]);
  return amount;
}

function createAssociatedTokenAccountInstruction(payer: Address, address: Address, owner: Address, mint: Address): Instruction {
  return {
    programAddress: ASSOCIATED_TOKEN_PROGRAM_ID,
    accounts: [
      { address: payer, role: AccountRole.WRITABLE_SIGNER },
      { address, role: AccountRole.WRITABLE },
      { address: owner, role: AccountRole.READONLY },
      { address: mint, role: AccountRole.READONLY },
      { address: SYSTEM_PROGRAM_ID, role: AccountRole.READONLY },
      { address: TOKEN_PROGRAM_ID, role: AccountRole.READONLY },
    ],
    data: new Uint8Array(),
  } as Instruction;
}

function formatTokenAmount(amount: bigint): string {
  const whole = amount / 1_000_000n;
  const fraction = (amount % 1_000_000n).toString().padStart(6, '0').replace(/0+$/, '');
  return `${whole}${fraction ? `.${fraction}` : ''} USDC`;
}

function getNextActionText(
  isFreelancer: boolean,
  isClient: boolean,
  contractStatus: string,
  agreement: ChainAgreementView | null,
  pendingAdvanceIndex: number,
  deliveredAdvanceIndex: number,
): string {
  if (!agreement) {
    if (contractStatus === 'client_claimed' && isFreelancer) return 'Te toca confirmar la wallet del cliente.';
    if (contractStatus === 'wallet_confirmed' && isFreelancer) return 'Te toca publicar el contrato en Devnet.';
    if (contractStatus === 'wallet_confirmed' && isClient) return 'Esperando que el freelancer publique el contrato.';
    return 'Revisa el contrato y el estado de la invitación.';
  }
  if (agreement.state === 0) return isClient ? 'Lee el contrato y acéptalo con tu wallet.' : 'El contrato está publicado; el cliente puede aceptarlo.';
  if (agreement.state === 1) return isClient ? 'Te toca depositar el primer 50%.' : 'El cliente ya aceptó el contrato en Devnet.';
  if (agreement.state === 2) {
    if (isFreelancer && pendingAdvanceIndex >= 0) return `Te toca registrar la entrega del avance ${pendingAdvanceIndex + 1}.`;
    if (isClient && deliveredAdvanceIndex >= 0) return `Te toca revisar el avance ${deliveredAdvanceIndex + 1}.`;
    if (isFreelancer && deliveredAdvanceIndex >= 0) return 'El avance está en revisión del cliente.';
    return 'Esperando la siguiente entrega del freelancer.';
  }
  return `Estado del acuerdo: ${STATUS[['published', 'accepted', 'funded', 'paused', 'disputed', 'closed'][agreement.state]] ?? 'consulta Devnet'}.`;
}

function hasCompleteFileSet(files: AdvanceFileRow[], advanceIndex: number, quantity: number): boolean {
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100) return false;
  for (const kind of ['preview', 'final'] as const) {
    const slots = files.filter((file) => file.advance_index === advanceIndex && file.kind === kind).map((file) => file.slot).sort((a, b) => a - b);
    if (slots.length !== quantity || slots.some((slot, index) => slot !== index + 1)) return false;
  }
  return true;
}

function getAcceptAttribute(formats: string[]): string {
  const extensions: Record<string, string[]> = { PDF: ['pdf'], DOCX: ['docx'], PNG: ['png'], JPG: ['jpg', 'jpeg'], MP4: ['mp4'], MP3: ['mp3'], ZIP: ['zip'], CSV: ['csv'], STEP: ['step', 'stp'], STL: ['stl'], OBJ: ['obj'], GLB: ['glb'] };
  return formats.flatMap((format) => (extensions[format.toUpperCase()] ?? []).map((extension) => `.${extension}`)).join(',');
}

function formatFileSize(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 1024 * 1024 ? 2 : 1)} MB`;
}

function PreviewLink({ file, href }: { file: AdvanceFileRow; href: string }) {
  if (file.mime_type.startsWith('image/')) return <a href={href} target="_blank" rel="noreferrer"><img className="preview-file-image" src={href} alt={`Preview ${file.slot}`} /></a>;
  if (file.mime_type.startsWith('video/')) return <video className="preview-file-video" src={href} controls preload="metadata" />;
  if (file.mime_type.startsWith('audio/')) return <audio src={href} controls preload="metadata" />;
  return <a className="text-button" href={href} target="_blank" rel="noreferrer">Abrir preview temporal</a>;
}
