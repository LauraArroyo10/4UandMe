import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  amountToBaseUnits,
  canonicalContract,
  contractHashHex,
  DEMO_TERMS,
  resizeAdvances,
  validateContract,
} from '../src/lib/contracts.ts';

const validTerms = {
  ...DEMO_TERMS,
  advances: [
    { ...DEMO_TERMS.advances[0], deliverables: 'Diseño inicial', acceptanceCriteria: 'Incluye tres pantallas' },
    { ...DEMO_TERMS.advances[1], deliverables: 'Archivos finales', acceptanceCriteria: 'Incluye fuentes editables' },
  ],
};

test('convierte cantidades de hasta seis decimales a unidades mínimas', () => {
  assert.equal(amountToBaseUnits('100'), 100_000_000n);
  assert.equal(amountToBaseUnits('0.000001'), 1n);
  assert.equal(amountToBaseUnits('1.123456'), 1_123_456n);
  assert.equal(amountToBaseUnits('1.1234567'), null);
});

test('valida demo con un tramo, mitad fondeada y dos avances de 25', () => {
  assert.equal(validateContract('Diseño de marca', 'Entrega de identidad visual completa.', validTerms), null);
  assert.equal(amountToBaseUnits(validTerms.totalAmount) / 2n / 2n, 25_000_000n);
});

test('rechaza avances impares o un monto que no se pueda repartir', () => {
  assert.match(validateContract('Diseño', 'Descripción suficientemente larga.', { ...validTerms, advanceCount: 3 }), /par/);
  assert.match(validateContract('Diseño', 'Descripción suficientemente larga.', { ...validTerms, totalAmount: '100.000001' }), /mitades iguales/);
});

test('requiere criterios y formatos para cada avance', () => {
  const terms = { ...validTerms, advances: [{ ...validTerms.advances[0], formats: [] }, validTerms.advances[1]] };
  assert.match(validateContract('Diseño', 'Descripción suficientemente larga.', terms), /formato/);
});

test('el hash es determinista y cambia si cambia una condición', async () => {
  const input = {
    contractNumber: 4,
    freelancerWallet: 'freelancer',
    clientWallet: 'client',
    mediatorWallet: 'mediator',
    mintAddress: 'mint',
    title: 'Diseño',
    description: 'Descripción',
    terms: validTerms,
  };
  assert.equal(await contractHashHex(input), await contractHashHex(input));
  assert.notEqual(canonicalContract(input), canonicalContract({ ...input, terms: { ...validTerms, includedChanges: '3' } }));
  assert.match(await contractHashHex(input), /^[0-9a-f]{64}$/);
});

test('redimensionar avances conserva los existentes y crea los nuevos pendientes', () => {
  const advances = resizeAdvances(validTerms.advances, 4);
  assert.equal(advances.length, 4);
  assert.equal(advances[0].deliverables, 'Diseño inicial');
  assert.equal(advances[2].deliverables, '');
});
