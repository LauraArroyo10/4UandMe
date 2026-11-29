import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const rpcUrl = process.env.NEXT_PUBLIC_SOLANA_RPC_URL?.trim() || 'https://api.devnet.solana.com';
  const expectedHash = process.env.DEVNET_PROGRAM_SHA256?.toLowerCase() ?? '';
  let rpcHost: string | null = null;
  try {
    rpcHost = new URL(rpcUrl).host;
  } catch {
    // Return a null host without exposing the configured URL.
  }
  if (!/^[0-9a-f]{64}$/.test(expectedHash)) {
    return NextResponse.json({ configured: false, reason: 'missing_expected_hash', rpcHost }, { headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({ configured: true, expectedHash, rpcHost }, { headers: { 'Cache-Control': 'no-store' } });
}
