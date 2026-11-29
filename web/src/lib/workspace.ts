import type { ProfileRole } from './onboarding';

export type WorkspaceLink = {
  href: '/contratos' | '/contrato/nuevo';
  title: string;
  description: string;
};

const historyLink: WorkspaceLink = {
  href: '/contratos',
  title: 'Historial de contratos',
  description: 'Consulta tus acuerdos y su estado.',
};

export function workspaceLinks(role: ProfileRole): WorkspaceLink[] {
  if (role === 'cliente') return [historyLink];
  return [
    historyLink,
    {
      href: '/contrato/nuevo',
      title: 'Crear contrato',
      description: 'Inicia un acuerdo con un cliente.',
    },
  ];
}
