import { AuthFlow } from '@/components/auth-flow';

export default function Home() {
  return (
    <main className="shell">
      <header className="topbar">
        <a className="brand" href="/">4U<span>&</span>Me</a>
        <div className="topbar-right">
          <span className="network"><i /> Solana Devnet</span>
          <span className="topbar-note">Acuerdos de trabajo, paso a paso</span>
        </div>
      </header>
      <div className="page-layout">
        <aside className="side-note">
          <div className="step-number">01 <span>/ 05</span></div>
          <p className="eyebrow">TU CUENTA</p>
          <h1>Trabajo claro.<br />Personas verificadas.</h1>
          <p className="side-copy">Conecta tu wallet para iniciar sesión. La firma solo verifica que es tuya; no mueve fondos.</p>
          <div className="progress-track"><span /></div>
          <p className="side-foot">Paso 1 · Acceso y perfil</p>
        </aside>
        <section className="content">
          <AuthFlow />
          <footer className="footer-note">El nombre y el correo se guardan en Supabase. Ningún dato personal se escribe en Solana.</footer>
        </section>
      </div>
    </main>
  );
}
