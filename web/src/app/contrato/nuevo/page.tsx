import Link from 'next/link';
import { WorkspaceRoute } from '@/components/workspace-route';

export default function NewContractPage() {
  return (
    <main className="shell">
      <header className="topbar">
        <Link className="brand" href="/">4U<span>&</span>Me</Link>
        <div className="topbar-right"><span className="network"><i /> Solana Devnet</span></div>
      </header>
      <div className="workspace-layout"><WorkspaceRoute section="create" /></div>
    </main>
  );
}
