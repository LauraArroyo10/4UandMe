import assert from 'node:assert/strict';
import { test } from 'node:test';
import { workspaceLinks } from '../src/lib/workspace.ts';

test('el cliente solo ve el historial de contratos', () => {
  assert.deepEqual(workspaceLinks('cliente').map(({ href }) => href), ['/contratos']);
});

test('el freelancer puede abrir el historial y la ruta para crear contrato', () => {
  assert.deepEqual(workspaceLinks('freelancer').map(({ href }) => href), ['/contratos', '/contrato/nuevo']);
});
