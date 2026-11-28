import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildProfileInsert, validateOnboarding } from '../src/lib/onboarding.ts';

const users = [
  {
    id: 'user-client-01',
    wallet: '2AQSsoXoD3jSnXRB859F4t3HCeDAFjowxfqxdsUV4Xmc',
    input: {
      fullName: 'Ana Cliente',
      email: 'ana@example.test',
      role: 'cliente',
      adultConfirmed: true,
      dataConsent: true,
    },
  },
  {
    id: 'user-freelancer-02',
    wallet: 'FqDaA5GKw4irztaws2D3Tqy8WoY2rJ8QuvHVX8FD4pjd',
    input: {
      fullName: 'Luis Freelancer',
      email: 'luis@example.test',
      role: 'freelancer',
      adultConfirmed: true,
      dataConsent: true,
    },
  },
];

test('dos wallets distintas pueden registrar perfiles separados con roles permitidos', () => {
  const [client, freelancer] = users.map(({ id, wallet, input }) =>
    buildProfileInsert(id, wallet, input, '2026-11-28T12:00:00.000Z'),
  );

  assert.notEqual(client.user_id, freelancer.user_id);
  assert.notEqual(client.wallet_address, freelancer.wallet_address);
  assert.equal(client.role, 'cliente');
  assert.equal(freelancer.role, 'freelancer');
  assert.equal(client.adult_confirmed, true);
  assert.ok(client.data_consent_at);
});

test('no permite terminar el registro si falta consentimiento o mayoría de edad', () => {
  assert.match(validateOnboarding({ ...users[0].input, adultConfirmed: false }), /mayoría de edad/);
  assert.match(validateOnboarding({ ...users[1].input, dataConsent: false }), /consentimiento/);
});
