import Link from 'next/link';
import { InvitationClaim } from '@/components/invitation-claim';

export const metadata = { referrer: 'no-referrer' as const };

export default function InvitationPage() {
  return <main className="shell"><header className="topbar"><Link className="brand" href="/">4U<span>&</span>Me</Link><div className="topbar-right"><span className="network"><i /> Solana Devnet</span></div></header><div className="workspace-layout"><InvitationClaim /></div></main>;
}
