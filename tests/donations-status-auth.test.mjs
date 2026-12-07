import test from 'node:test';
import assert from 'node:assert/strict';

test('payment status credentials use an Authorization header, never a URL query', async () => {
  const { statusCredentials } = await import('../src/lib/donations/status-credentials.mjs');
  const request = new Request('https://example.org/api/donations/status?id=donation', {headers:{Authorization:'Bearer '+ 'x'.repeat(43)}});
  assert.deepEqual(statusCredentials(request), {id:'donation',token:'x'.repeat(43)});
  assert.throws(() => statusCredentials(new Request('https://example.org/api/donations/status?id=donation&token=secret')), error => error.status===400);
  assert.throws(() => statusCredentials(new Request('https://example.org/api/donations/status?id=donation')), error => error.status===401);
  assert.throws(() => statusCredentials(new Request('https://example.org/api/donations/status?id=donation',{headers:{Authorization:'Basic secret'}})), error => error.status===401);
});

test('the management page reads status with its own token, and only then', async () => {
  const { statusGETWith } = await import('../src/lib/donations/handlers.mjs');
  const seen = [];
  const handler = statusGETWith({
    lookup: async (id, token, manage) => {
      seen.push({ id, token, manage });
      return {
        id: '0930b969-a53b-4ff2-8a2d-f8374cbe4d4f',
        status: 'pending',
        provider: 'stripe',
        frequency: 'monthly',
        amount: 5000,
        currency: 'BRL',
        public_consent: false,
        creation_state: 'created',
      };
    },
    limit: async () => {},
    refresh: async () => null,
    decrypt: () => null,
  });
  const token = 'y'.repeat(43);
  const request = new Request(
    'https://example.org/api/donations/status?manage=1&id=0930b969-a53b-4ff2-8a2d-f8374cbe4d4f',
    { headers: { Authorization: 'Bearer ' + token } },
  );
  const response = await handler(request);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].manage, true);
  const body = await response.json();
  assert.equal(body.publicConsent, false);
  // Without the flag the same call stays in status-token mode.
  await handler(new Request('https://example.org/api/donations/status?id=0930b969-a53b-4ff2-8a2d-f8374cbe4d4f',
    { headers: { Authorization: 'Bearer ' + token } }));
  assert.equal(seen[1].manage, false);
});
