import test from "node:test";
import assert from "node:assert/strict";
import {
  validateCheckout,
  config,
  safeUrl,
  newToken,
  tokenHash,
  verifyHmac,
} from "../src/lib/donations/core.mjs";

test("checkout validates server money, privacy, and independent consent", () => {
  const input = {
    provider: "stripe",
    frequency: "monthly",
    currency: "USD",
    amount: 1000,
    email: "alice@example.org",
    firstName: "Alice",
    lastName: "Doe",
    idempotencyKey: "8a345b6a-9c24-44e0-93f4-77ae69116df8",
  };
  assert.equal(validateCheckout(input).newsletterConsent, false);
  assert.equal(validateCheckout(input).publicConsent, false);
  for (const amount of [0, 1, 100000001, NaN, 1.5, "1000"])
    assert.throws(() => validateCheckout({ ...input, amount }));
  assert.throws(() => validateCheckout({ ...input, currency: "EUR" }));
  assert.throws(() =>
    validateCheckout({
      ...input,
      frequency: "once",
      publicConsent: true,
      publicProfile: { name: "Alice" },
    }),
  );
  assert.throws(() => validateCheckout({ ...input, publicConsent: "yes" }));
  assert.equal(
    validateCheckout({
      ...input,
      provider: "btcpay",
      frequency: "once",
      direct: true,
      email: undefined,
      firstName: undefined,
      lastName: undefined,
    }).email,
    null,
  );
  assert.throws(() => validateCheckout({ ...input, direct: true }));
});
test("URL policy rejects script schemes, credentials, localhost and private hosts", () => {
  for (const url of [
    "javascript:alert(1)",
    "http://example.org",
    "https://user:pass@example.org",
    "https://localhost",
    "https://127.0.0.1",
    "https://10.2.3.4",
    "https://[::1]",
  ])
    assert.throws(() => safeUrl(url));
  assert.equal(
    safeUrl("https://example.org/alice"),
    "https://example.org/alice",
  );
});
test("capability tokens are random, hashed, signatures authenticate exact bytes", () => {
  const a = newToken(),
    b = newToken();
  assert.notEqual(a, b);
  assert.equal(a.length, 43);
  assert.equal(tokenHash(a).length, 64);
  assert.equal(verifyHmac("hello", "sha256=000", "secret"), false);
});
test("payment config fails closed without explicit flags and valid origin", () => {
  const c = config({});
  assert.equal(c.enabled, false);
  assert.equal(c.stripeEnabled, false);
  assert.throws(() =>
    config({
      DONATIONS_ENABLED: "true",
      DONATIONS_DATABASE_URL: "postgres://x",
      DONATIONS_ORIGIN: "not a URL",
      DONATIONS_TOKEN_SECRET: "a-test-token-secret-32-characters",
    }),
  );
});
test("restricted live Stripe keys only enable intake in matching live mode", () => {
  const env = {
    DONATIONS_ENABLED: "true",
    DONATIONS_DATABASE_URL: "postgres://x",
    DONATIONS_ORIGIN: "https://example.org",
    DONATIONS_TOKEN_SECRET: "a-test-token-secret-32-characters",
    STRIPE_SECRET_KEY: "rk_live_fixture",
    STRIPE_PUBLISHABLE_KEY: "pk_live_fixture",
    STRIPE_WEBHOOK_SECRET: "whsec_fixture",
  };
  assert.equal(config(env).stripeEnabled, false);
  const live = { ...env, DONATIONS_ALLOW_LIVE: "true" };
  assert.equal(config(live).stripeEnabled, true);
  assert.equal(config({ ...live, STRIPE_PUBLISHABLE_KEY: "pk_test_fixture" }).stripeEnabled, false);
  assert.equal(config({ ...live, DONATIONS_ENABLED: "false" }).stripeEnabled, false);
});
test("empty BTCPay plan JSON does not enable monthly checkout", () => {
  const env = {
    DONATIONS_ENABLED: "true",
    DONATIONS_DATABASE_URL: "postgres://x",
    DONATIONS_ORIGIN: "https://example.org",
    DONATIONS_TOKEN_SECRET: "a-test-token-secret-32-characters",
    BTCPAY_MANUAL_PLEDGES: "true",
    BTCPAY_MONTHLY_PLANS: "{}",
  };
  assert.equal(config(env).bitcoinMonthlyEnabled, false);
  assert.equal(config({ ...env, BTCPAY_MONTHLY_OFFERING_ID: "fixture" }).bitcoinMonthlyEnabled, true);
});

test("Pix is accepted only for a one-off gift in BRL and stays inside Stripe", () => {
  const env = {
    DONATIONS_ENABLED: "true",
    DONATIONS_ALLOW_LIVE: "true",
    DONATIONS_ORIGIN: "https://vinteum.org",
    DONATIONS_TOKEN_SECRET: "x".repeat(40),
    DATABASE_URL: "postgres://u:p@127.0.0.1:5432/db",
    DONATIONS_DATABASE_URL: "postgres://u:p@127.0.0.1:5432/db",
    STRIPE_SECRET_KEY: "sk_live_fixture",
    STRIPE_PUBLISHABLE_KEY: "pk_live_fixture",
    STRIPE_WEBHOOK_SECRET: "whsec_fixture",
    STRIPE_DONATION_CURRENCIES: "USD,BRL",
  };
  const cfg = config(env);
  const base = {
    provider: "stripe",
    frequency: "once",
    currency: "BRL",
    amount: 5000,
    email: "donor@example.org",
    idempotencyKey: "b71a538a-613d-42f3-be10-dcec0876a8cd",
  };
  assert.equal(validateCheckout({ ...base, method: "pix" }, cfg).method, "pix");
  assert.equal(validateCheckout(base, cfg).method, "card", "card is the default rail");
  assert.throws(
    () => validateCheckout({ ...base, method: "pix", currency: "USD" }, cfg),
    /one-off gift in BRL/,
  );
  assert.throws(
    () => validateCheckout({ ...base, method: "pix", frequency: "monthly" }, cfg),
    /one-off gift in BRL/,
  );
  assert.throws(
    () => validateCheckout({ ...base, method: "pix", provider: "btcpay" }, cfg),
    /Invalid payment method/,
  );
});

test("the Stripe session asks for the rail with the parameter this API version keeps", async () => {
  const { stripeCreate } = await import("../src/lib/donations/providers.mjs");
  const seen = [];
  const stripe = {
    checkout: {
      sessions: {
        create: async (payload) => {
          seen.push(payload);
          return { id: "cs_test_fixture", client_secret: "cs_secret_fixture" };
        },
      },
    },
  };
  await stripeCreate(
    {
      id: "0f0f0f0f-0000-4000-8000-000000000000",
      provider: "stripe",
      frequency: "once",
      currency: "BRL",
      amount: 5000,
      email: "donor@example.org",
      locale: "en",
      method: "pix",
    },
    stripe,
  );
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].allowed_payment_method_types, ["pix"]);
  assert.equal(
    seen[0].payment_method_types,
    undefined,
    "this API version rejects the removed parameter",
  );
});
