import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  deliveryHashForFiles,
  hasExpectedFileSignature,
  MAX_PROJECT_FILE_BYTES,
  validateProjectFileDescriptor,
} from '../src/lib/file-validation.ts';

test('valida extensión, MIME y tamaño contra los formatos del contrato', () => {
  assert.equal(validateProjectFileDescriptor({ name: 'entrega.pdf', type: 'application/pdf', size: 120 }, ['PDF']), null);
  assert.match(validateProjectFileDescriptor({ name: 'entrega.exe', type: 'application/octet-stream', size: 120 }, ['PDF']) ?? '', /no está permitido/);
  assert.match(validateProjectFileDescriptor({ name: 'entrega.pdf', type: 'image/png', size: 120 }, ['PDF']) ?? '', /MIME/);
  assert.match(validateProjectFileDescriptor({ name: 'entrega.pdf', type: 'application/pdf', size: MAX_PROJECT_FILE_BYTES + 1 }, ['PDF']) ?? '', /supera el límite/);
});

test('comprueba firmas reales para formatos binarios y de texto seleccionados', () => {
  assert.equal(hasExpectedFileSignature('PDF', new TextEncoder().encode('%PDF-1.7')), true);
  assert.equal(hasExpectedFileSignature('PNG', Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), true);
  assert.equal(hasExpectedFileSignature('MP4', Uint8Array.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32])), true);
  assert.equal(hasExpectedFileSignature('STEP', new TextEncoder().encode('ISO-10303-21;\n')), true);
  assert.equal(hasExpectedFileSignature('PDF', new TextEncoder().encode('not a pdf')), false);
});

test('el hash de entrega es reproducible y exige cantidad y slots completos', async () => {
  const single = '12'.repeat(32);
  assert.equal(await deliveryHashForFiles([{ slot: 1, sha256: single }], 1), single);
  const files = [{ slot: 2, sha256: '22'.repeat(32) }, { slot: 1, sha256: '11'.repeat(32) }];
  assert.equal(await deliveryHashForFiles(files, 2), await deliveryHashForFiles([...files].reverse(), 2));
  await assert.rejects(() => deliveryHashForFiles(files, 1), /exactamente 1/);
  await assert.rejects(() => deliveryHashForFiles([{ slot: 2, sha256: single }], 1), /exactamente 1/);
});
