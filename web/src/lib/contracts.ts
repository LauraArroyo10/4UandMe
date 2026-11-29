export type AdvanceTerms = {
  deliverables: string;
  acceptanceCriteria: string;
  quantity: string;
  formats: string[];
  dueDays: string;
};

export type ContractTerms = {
  template: string;
  totalAmount: string;
  trancheCount: 1;
  advanceCount: number;
  reviewWindowSeconds: string;
  deliveryDays: string;
  advances: AdvanceTerms[];
  includedChanges: string;
  licenseTerms: string;
  noResponseConsequence: string;
  noDeliveryConsequence: string;
};

export type ContractHashInput = {
  contractNumber: number | string;
  freelancerWallet: string;
  clientWallet: string;
  mediatorWallet: string;
  mintAddress: string;
  title: string;
  description: string;
  terms: ContractTerms;
};

export const DEMO_TERMS: ContractTerms = {
  template: 'general',
  totalAmount: '100',
  trancheCount: 1,
  advanceCount: 2,
  reviewWindowSeconds: '60',
  deliveryDays: '7',
  advances: [
    { deliverables: '', acceptanceCriteria: '', quantity: '1', formats: ['PDF'], dueDays: '3' },
    { deliverables: '', acceptanceCriteria: '', quantity: '1', formats: ['PDF'], dueDays: '7' },
  ],
  includedChanges: '2',
  licenseTerms: 'Licencias y derechos de autor: texto pendiente de revisión por abogado.',
  noResponseConsequence: 'Consecuencia por no responder: pendiente de acordar por las partes.',
  noDeliveryConsequence: 'Consecuencia por no entregar: pendiente de acordar por las partes.',
};

export const CONTRACT_TEMPLATES: Record<string, { label: string; description: string; advances: [string, string] }> = {
  general: { label: 'Servicio general', description: 'Acuerdo de prestación de servicios definido por las partes.', advances: ['Primer avance y entregables acordados', 'Entrega final y archivos acordados'] },
  design: { label: 'Diseño', description: 'Diseño visual con entregables y criterios definidos por las partes.', advances: ['Propuesta visual inicial', 'Archivos finales y exportaciones'] },
  software: { label: 'Desarrollo de software', description: 'Trabajo de software con entregables técnicos definidos por las partes.', advances: ['Implementación funcional inicial', 'Código y documentación final'] },
};

const MAX_U64 = BigInt('18446744073709551615');
const TOKEN_SCALE = BigInt(1_000_000);
const TWO = BigInt(2);

export function amountToBaseUnits(input: string): bigint | null {
  const value = input.trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d{1,6})?$/.test(value)) return null;
  const [whole, fraction = ''] = value.split('.');
  return BigInt(whole) * TOKEN_SCALE + BigInt(fraction.padEnd(6, '0') || '0');
}

export function resizeAdvances(advances: AdvanceTerms[], count: number): AdvanceTerms[] {
  return Array.from({ length: count }, (_, index) => advances[index] ?? {
    deliverables: '',
    acceptanceCriteria: '',
    quantity: '1',
    formats: ['PDF'],
    dueDays: '',
  });
}

export function validateContract(title: string, description: string, terms: ContractTerms): string | null {
  if (title.trim().length < 3 || title.trim().length > 120) return 'El título debe tener entre 3 y 120 caracteres.';
  if (description.trim().length < 10 || description.trim().length > 4000) return 'La descripción debe tener entre 10 y 4.000 caracteres.';
  const total = amountToBaseUnits(terms.totalAmount);
  if (total === null || total <= BigInt(0) || total > MAX_U64 || total % TWO !== BigInt(0)) return 'El total debe caber en el programa, tener hasta 6 decimales y poder dividirse en dos mitades iguales.';
  if (!Number.isInteger(terms.advanceCount) || terms.advanceCount < 2 || terms.advanceCount > 100 || terms.advanceCount % 2 !== 0) {
    return 'El número de avances debe ser par, entre 2 y 100.';
  }
  const fundedHalf = total / TWO;
  if (fundedHalf % BigInt(terms.advanceCount) !== BigInt(0) || fundedHalf / BigInt(terms.advanceCount) <= BigInt(0)) {
    return 'La mitad que se deposita debe poder repartirse por igual entre los avances.';
  }
  if (!Number.isInteger(Number(terms.reviewWindowSeconds)) || Number(terms.reviewWindowSeconds) <= 0) return 'Indica un plazo de revisión mayor que cero segundos.';
  if (!Number.isInteger(Number(terms.deliveryDays)) || Number(terms.deliveryDays) <= 0) return 'Indica un plazo de entrega mayor que cero días.';
  if (terms.advances.length !== terms.advanceCount) return 'Completa la configuración de todos los avances.';
  for (let index = 0; index < terms.advances.length; index += 1) {
    const advance = terms.advances[index];
    if (advance.deliverables.trim().length < 3) return `Describe los entregables del avance ${index + 1}.`;
    if (advance.acceptanceCriteria.trim().length < 3) return `Escribe los criterios de aceptación del avance ${index + 1}.`;
    if (!Number.isInteger(Number(advance.quantity)) || Number(advance.quantity) < 1) return `Indica una cantidad válida para el avance ${index + 1}.`;
    if (!advance.formats.length) return `Elige al menos un formato para el avance ${index + 1}.`;
    if (!Number.isInteger(Number(advance.dueDays)) || Number(advance.dueDays) < 1) return `Indica la fecha límite del avance ${index + 1} en días.`;
  }
  if (!Number.isInteger(Number(terms.includedChanges)) || Number(terms.includedChanges) < 0) return 'Indica cuántos cambios se incluyen.';
  if (!terms.licenseTerms.trim() || !terms.noResponseConsequence.trim() || !terms.noDeliveryConsequence.trim()) return 'Completa licencias y consecuencias, aunque sea indicando que quedan pendientes de revisión.';
  return null;
}

function stableValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => [key, stableValue(item)]));
  }
  return value;
}

export function canonicalContract(input: ContractHashInput): string {
  return JSON.stringify(stableValue({ version: 1, ...input }));
}

export async function contractHashHex(input: ContractHashInput): Promise<string> {
  const bytes = new TextEncoder().encode(canonicalContract(input));
  const digest = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

