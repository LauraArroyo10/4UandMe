import { createHash } from 'node:crypto';
import { getAddressDecoder } from '@solana/kit';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

const UPGRADEABLE_LOADER = 'BPFLoaderUpgradeab1e11111111111111111111111';

type AccountResponse = {
  result?: { value: null | { data: [string, string]; executable: boolean; owner: string } };
  error?: { message?: string };
};

export async function GET() {
  const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL ?? 'https://api.devnet.solana.com';
  const programAddress = process.env.NEXT_PUBLIC_PROGRAM_ID ?? '';
  const expectedHash = process.env.DEVNET_PROGRAM_SHA256?.toLowerCase() ?? '';
  if (!programAddress || !/^[0-9a-f]{64}$/.test(expectedHash)) {
    return NextResponse.json({ ready: false, reason: 'missing_expected_hash' }, { headers: { 'Cache-Control': 'no-store' } });
  }

  try {
    const program = await getAccount(rpcUrl, programAddress);
    if (!program || !program.executable || program.owner !== UPGRADEABLE_LOADER) {
      return NextResponse.json({ ready: false, reason: 'program_not_deployed' }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const programDataBytes = decodeData(program.data);
    if (readU32(programDataBytes, 0) !== 2 || programDataBytes.length < 36) {
      return NextResponse.json({ ready: false, reason: 'unsupported_loader' }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const programDataAddress = getAddressDecoder().decode(programDataBytes.subarray(4, 36));
    const programData = await getAccount(rpcUrl, programDataAddress);
    if (!programData || programData.owner !== UPGRADEABLE_LOADER) {
      return NextResponse.json({ ready: false, reason: 'program_data_missing' }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const bytes = decodeData(programData.data);
    if (readU32(bytes, 0) !== 3 || bytes.length < 13) {
      return NextResponse.json({ ready: false, reason: 'invalid_program_data' }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const authorityOption = bytes[12];
    const executableOffset = authorityOption === 1 ? 45 : authorityOption === 0 ? 13 : -1;
    if (executableOffset < 0 || bytes.length <= executableOffset) {
      return NextResponse.json({ ready: false, reason: 'invalid_program_data' }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const actualHash = createHash('sha256').update(bytes.subarray(executableOffset)).digest('hex');
    return NextResponse.json({ ready: actualHash === expectedHash, reason: actualHash === expectedHash ? 'verified' : 'binary_mismatch' }, { headers: { 'Cache-Control': 'no-store' } });
  } catch {
    return NextResponse.json({ ready: false, reason: 'rpc_unavailable' }, { headers: { 'Cache-Control': 'no-store' } });
  }
}

async function getAccount(rpcUrl: string, address: string) {
  const response = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({ jsonrpc: '2.0', id: '4ume-devnet-program-check', method: 'getAccountInfo', params: [address, { commitment: 'finalized', encoding: 'base64' }] }),
  });
  if (!response.ok) throw new Error('RPC request failed');
  const body = await response.json() as AccountResponse;
  if (body.error) throw new Error(body.error.message ?? 'RPC error');
  return body.result?.value ?? null;
}

function decodeData(data: [string, string]): Uint8Array {
  if (data[1] !== 'base64') throw new Error('Unexpected account encoding');
  return Uint8Array.from(Buffer.from(data[0], 'base64'));
}

function readU32(bytes: Uint8Array, offset: number): number {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(offset, true);
}
