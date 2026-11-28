import { CreateAgreement } from '@/components/create-agreement';

export default function Home() {
  return <main className="shell">
    <header className="topbar"><a className="brand" href="/">4U<span>&</span>Me</a><div className="topbar-right"><span className="network"><i /> Devnet</span><span className="topbar-note">Acuerdos de trabajo, paso a paso</span></div></header>
    <div className="page-layout">
      <aside className="side-note"><div className="step-number">01 <span>/ 04</span></div><p className="eyebrow">NUEVO ACUERDO</p><h1>Trabajo claro.<br />Pagos seguros.</h1><p className="side-copy">Define el acuerdo. El dinero se mueve cuando cada persona cumple su parte.</p><div className="progress-track"><span /></div><p className="side-foot">Paso 1 · Crear acuerdo</p></aside>
      <section className="content"><div className="content-heading"><div><p className="eyebrow">PARA EL FREELANCER</p><h2>Crea un acuerdo</h2></div><span className="status-tag">Borrador</span></div><p className="intro">Registra las personas y las condiciones. El cliente revisará y aceptará el acuerdo en el siguiente paso.</p><CreateAgreement /><footer className="footer-note">Los datos personales y el texto del contrato no se guardan en la cadena.</footer></section>
    </div>
  </main>;
}
