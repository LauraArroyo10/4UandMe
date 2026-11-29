import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
export const revalidate = 0;

export async function GET() {
  const configured = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() &&
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() &&
    process.env.NEXT_PUBLIC_PROGRAM_ID?.trim(),
  );
  return NextResponse.json({ configured, maxFileBytes: 25 * 1024 * 1024 }, { headers: { 'Cache-Control': 'no-store' } });
}
