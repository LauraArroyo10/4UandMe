import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const expectedHash = process.env.DEVNET_PROGRAM_SHA256?.toLowerCase() ?? '';
  if (!/^[0-9a-f]{64}$/.test(expectedHash)) {
    return NextResponse.json({ configured: false, reason: 'missing_expected_hash' }, { headers: { 'Cache-Control': 'no-store' } });
  }
  return NextResponse.json({ configured: true, expectedHash }, { headers: { 'Cache-Control': 'no-store' } });
}
