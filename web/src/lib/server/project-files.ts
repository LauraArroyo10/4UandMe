import 'server-only';

import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js';
import { getAgreementDecoder } from '@/generated/accounts/agreement';
import { findAgreementPda } from '@/generated/pdas';
import { amountToBaseUnits, contractHashHex, type ContractTerms } from '@/lib/contracts';
import type { Address } from '@solana/kit';

export type ServerContract = {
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
};

export type VerifiedAgreement = { state: number; advances: Array<{ state: number; deliveryHash: Uint8Array }> };

export function getServerSupabase(): SupabaseClient | null {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) return null;
  return createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
}

export async function authenticateBearer(authorization: string | null): Promise<User | null> {
  const token = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim();
  if (!token || !url || !anonKey) return null;
  const authClient = createClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  });
  const { data, error } = await authClient.auth.getUser(token);
  return error ? null : data.user;
}

export async function readVerifiedAgreement(contract: ServerContract): Promise<VerifiedAgreement | null> {
  const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim() || 'https://api.devnet.solana.com';
  const programId = process.env.NEXT_PUBLIC_PROGRAM_ID?.trim();
  if (!programId || !contract.client_wallet) return null;
  const expectedHash = await calculateContractHash(contract);
  const [agreementAddress] = await findAgreementPda(
    { freelancer: contract.freelancer_wallet as Address, agreementId: BigInt(contract.contract_number) },
    { programAddress: programId as Address },
  );
  const response = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    cache: 'no-store',
    body: JSON.stringify({ jsonrpc: '2.0', id: '4ume-final-file-check', method: 'getAccountInfo', params: [agreementAddress, { commitment: 'confirmed', encoding: 'base64' }] }),
  });
  if (!response.ok) throw new Error('Devnet RPC rechazó la lectura del acuerdo.');
  const result = await response.json() as { result?: { value?: { owner: string; data: [string, 'base64'] } | null }; error?: unknown };
  const account = result.result?.value;
  if (result.error || !account || account.owner !== programId || account.data[1] !== 'base64') return null;
  const decoded = getAgreementDecoder().decode(Uint8Array.from(Buffer.from(account.data[0], 'base64')));
  const actualHash = Array.from(decoded.contractHash, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const expectedAmount = amountToBaseUnits(contract.terms.totalAmount);
  if (
    decoded.freelancer !== contract.freelancer_wallet || decoded.client !== contract.client_wallet ||
    decoded.mediator !== contract.mediator_wallet || decoded.mint !== contract.mint_address ||
    decoded.agreementId !== BigInt(contract.contract_number) || decoded.advanceCount !== contract.terms.advanceCount ||
    expectedAmount === null || decoded.totalAmount !== expectedAmount || actualHash !== expectedHash
  ) return null;
  return {
    state: Number(decoded.state),
    advances: decoded.advances.map((advance) => ({ state: Number(advance.state), deliveryHash: Uint8Array.from(advance.deliveryHash) })),
  };
}

async function calculateContractHash(contract: ServerContract): Promise<string> {
  return contractHashHex({
    contractNumber: contract.contract_number,
    freelancerWallet: contract.freelancer_wallet,
    clientWallet: contract.client_wallet ?? '',
    mediatorWallet: contract.mediator_wallet,
    mintAddress: contract.mint_address,
    title: contract.title,
    description: contract.description,
    terms: contract.terms,
  });
}
