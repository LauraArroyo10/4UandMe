import Link from 'next/link';
import { ProjectContract } from '@/components/project-contract';

export default async function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <main className="shell"><header className="topbar"><Link className="brand" href="/">4U<span>&</span>Me</Link><div className="topbar-right"><span className="network"><i /> Solana Devnet</span></div></header><div className="workspace-layout"><ProjectContract id={id} /></div></main>;
}
