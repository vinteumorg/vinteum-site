# Wiring the production BTCPay store

The production instance is `https://pay.vinteum.org`, BTCPay 2.4.7 on mainnet, with one
store named **Donations** (`CACCZjm2Cd9bXcXf3EBxHAKoSAtHCuTQsS5AoYE5MpeM`). Nothing in
this document is code: the application reads everything from its environment.

## 1. Store-scoped API key

API keys belong to the user account, not to the store menu: **Manage account → API keys**
(`https://pay.vinteum.org/account`) → Generate Key. The store comes in through the
permission scope.

- Label: `vinteum-site-donations` (scoped, no spending).
- Permissions, scoped to this store only:
  - `btcpay.store.canviewinvoices`
  - `btcpay.store.cancreateinvoice`
  - `btcpay.store.canviewstoresettings`
  - `btcpay.store.canviewofferings`
  - `btcpay.store.canmodifyofferings`
  - `btcpay.store.canmanagesubscribers`
- No wallet, payout or withdrawal permission. The site never moves funds.
- The key is shown once. Hand it over through the private channel, never in chat
  or the repository.

## 2. Webhook

Store **Donations** → Webhooks → Create
(`https://pay.vinteum.org/stores/CACCZjm2Cd9bXcXf3EBxHAKoSAtHCuTQsS5AoYE5MpeM/webhooks`).

- Payload URL: `https://www.vinteum.org/api/donations/webhooks/btcpay`
- Secret: let BTCPay generate it and copy it.
- Authorized events (specific, not "everything"):
  `InvoiceCreated`, `InvoiceReceivedPayment`, `InvoiceProcessing`, `InvoiceExpired`,
  `InvoiceSettled`, `InvoiceInvalid`, `InvoicePaymentSettled`, `SubscriberCreated`,
  `SubscriberActivated`, `SubscriberPhaseChanged`, `SubscriberDisabled`, `PlanStarted`,
  `PaymentReminder`
- Automatic redelivery: on.

## 3. Monthly offering (later rollout only)

For the first launch, keep monthly Bitcoin disabled and leave both offering and plans blank. Do not create or enable an offering until its separate rollout is authorized and tested.

Store **Donations** → Offerings → Create
(`https://pay.vinteum.org/stores/CACCZjm2Cd9bXcXf3EBxHAKoSAtHCuTQsS5AoYE5MpeM/offerings`),
named for donors (for example `Vinteum monthly`). The site creates and repairs the per-currency plans inside an
existing offering; it does not create offerings.

Note the offering id from its page. Leave `BTCPAY_MONTHLY_PLANS` empty unless a plan
must be pinned; the site reads the offering, validates money and currency, and only
rewrites the currency of a plan it created itself and that nobody has used.

## 4. Environment

In the environment file used by `vinteum-site.service`:

```text
BTCPAY_ENABLED=true
BTCPAY_URL=https://pay.vinteum.org
BTCPAY_API_KEY=<scoped key>
BTCPAY_STORE_ID=CACCZjm2Cd9bXcXf3EBxHAKoSAtHCuTQsS5AoYE5MpeM
BTCPAY_WEBHOOK_SECRET=<webhook secret>
BTCPAY_TEST_NETWORK=false
BTCPAY_NETWORK_ATTESTATION_FILE=
BTCPAY_MANUAL_PLEDGES=false
BTCPAY_MONTHLY_OFFERING_ID=
BTCPAY_MONTHLY_PLANS=
DONATIONS_ALLOW_LIVE=false
```

`DONATIONS_ALLOW_LIVE=false` keeps the app in a guarded posture: the network assertion
only skips the test attestation when live payment is explicitly authorized, so with the
flag off Bitcoin stays unavailable rather than quietly charging a mainnet store. Bitcoin
cannot be rehearsed on mainnet, so it goes live in one step, after the owner authorizes
real payments.

## 5. Reminders

BTCPay sends the renewal reminder for manual monthly plans itself, from its own SMTP
settings (Server → Emails, `https://pay.vinteum.org/server/emails`). Use `smtp.resend.com`, port 465, user `resend`, password equal
to the Resend API key, sender `donations@mail.vinteum.org`, then send a test message.
Without this, a Bitcoin monthly donor is never reminded and the plan simply lapses.

## 6. Verify before announcing

1. With both rollout flags false, restart the service and check `GET /api/donations/config`. Mainnet Bitcoin should remain unavailable and monthly disabled.
2. After owner authorization, set `DONATIONS_ALLOW_LIVE=true` and `DONATIONS_ENABLED=true` for a controlled live smoke test. Confirm configuration, a small real one-off donation, its signed webhook, database state and confirmation email before announcing. Do not test monthly until its separate configuration and authorization are complete.
3. On failure, set `DONATIONS_ENABLED=false` to restore Geyser; retain credentials, database, webhook processing and reconciliation for existing payments.

Everything here is mainnet: any payment used to verify spends real money. See [the VM runbook](donations-vm.md) for deployment prerequisites.
