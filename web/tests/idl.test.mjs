import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';

const idlUrl = new URL('../../programa/target/idl/four_u_me.json', import.meta.url);
const idl = JSON.parse(await readFile(idlUrl, 'utf8'));

test('crear_acuerdo requiere las cuentas esperadas y la firma del freelancer', () => {
  const instruction = idl.instructions.find(({ name }) => name === 'crear_acuerdo');
  assert.ok(instruction, 'falta crear_acuerdo en el IDL');
  assert.deepEqual(instruction.accounts.map(({ name }) => name), [
    'freelancer', 'mint', 'agreement', 'vault_authority', 'custody',
    'token_program', 'associated_token_program', 'system_program',
  ]);
  assert.equal(instruction.accounts.find(({ name }) => name === 'freelancer').signer, true);
});

test('crear_acuerdo usa los argumentos esperados para la demo', () => {
  const args = idl.instructions.find(({ name }) => name === 'crear_acuerdo').args;
  assert.deepEqual(args.map(({ name, type }) => [name, type]), [
    ['client', 'pubkey'], ['mediator', 'pubkey'], ['agreement_id', 'u64'],
    ['total_amount', 'u64'], ['advance_count', 'u8'], ['review_window_seconds', 'i64'],
    ['contract_hash', { array: ['u8', 32] }],
  ]);
  assert.equal(100 * 10 ** 6, 100_000_000, '100 tokens corresponden a 100.000.000 unidades mínimas');
});
