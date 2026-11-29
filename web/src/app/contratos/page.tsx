import Link from 'next/link';
import { ContractsDashboard } from '@/components/contracts-dashboard';

export default function ContractsPage() {
  return (
    <main className="shell">
      <header className="topbar">
        <Link className="brand" href="/">4U<span>&</span>Me</Link>
        <div className="topbar-right"><span className="network"><i /> Solana Devnet</span></div>
      </header>
      <div className="workspace-layout"><ContractsDashboard /></div>
    </main>
  );
}
