import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { statusGETWith } from '../src/lib/donations/handlers.mjs';
import { seal, unseal } from '../src/lib/donations/secrets.mjs';

process.env.DONATIONS_TOKEN_SECRET = 'test-only-encryption-secret-'.repeat(2);
const token = 'x'.repeat(43);
const request = (value = token) => new Request('https://example.org/api/donations/status?id=example', { headers: { Authorization: `Bearer ${value}` } });
const ciphertext = seal({clientSecret:'cs_test_secret', token, manageToken:'must-not-leak'});
const donation = {id:'example', provider:'stripe', status:'pending', checkout_ciphertext:ciphertext, provider_id:'session', last_checked_at:new Date().toISOString(), amount:'12345', currency:'BRL', frequency:'monthly', donor_email:'private@example.org'};
const lookup = async (_id, supplied) => {
  if (supplied !== token) throw Object.assign(new Error('Not found'), {status:404});
  return donation;
};
const limit = async () => {};

test('authenticated status recovers only the pending Stripe client secret with no-store', async () => {
  const status = statusGETWith({lookup, limit, decrypt:unseal});
  const response = await status(request());
  assert.match(response.headers.get('cache-control'), /no-store/);
  const body = await response.json();
  assert.equal(body.clientSecret, 'cs_test_secret');
  assert.equal(body.token, undefined);
  assert.equal(body.manageToken, undefined);
  assert.equal(body.donor_email, undefined);
  await assert.rejects(() => status(request('z'.repeat(43))), /Not found/);
});

test('authenticated BTC status returns authoritative display totals without donor data', async () => {
  const status = statusGETWith({lookup:async (_id, supplied) => {
    assert.equal(supplied, token);
    return {...donation, provider:'btcpay'};
  }, limit});
  const body = await (await status(request())).json();
  assert.equal(body.amount, 123.45);
  assert.equal(body.currency, 'BRL');
  assert.equal(body.frequency, 'monthly');
  assert.equal(body.donor_email, undefined);
  assert.equal(body.clientSecret, undefined);
});

test('BTC panel waits for status totals and uses them instead of the reset draft', async () => {
  const source = await readFile(new URL('../src/app/components/donate/DonationsExperience.tsx', import.meta.url), 'utf8');
  assert.match(source, /checkout\.provider === "btcpay" && payment && checkoutTotal/);
  assert.match(source, /amount=\{checkoutTotal\.amount\}/);
  assert.match(source, /frequency=\{checkoutTotal\.frequency\}/);
  assert.match(source, /currency: checkoutTotal\.currency/);
});

test('reconciled terminal and processing statuses do not return stale secrets', async () => {
  for (const state of ['paid', 'failed', 'cancelled', 'expired', 'processing']) {
    const status = statusGETWith({lookup:async () => ({...donation, last_checked_at:null}), limit, refresh:async () => ({...donation, status:state}), decrypt:() => { throw Error('must not decrypt'); }});
    const body = await (await status(request())).json();
    assert.equal(body.status, state);
    assert.equal(body.clientSecret, undefined);
  }
});
