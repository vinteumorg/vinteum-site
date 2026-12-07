import { randomUUID } from "node:crypto";
import {
  check,
  config,
  validateCheckout,
  newToken,
  tokenHash,
  text,
  safeUrl,
} from "./core.mjs";
import { pool, transaction, enqueue } from "./db.mjs";
import { assertStripeCurrency } from "./readiness.mjs";
import { seal, unseal } from "./secrets.mjs";
import {
  stripeCreate,
  btcpayCreate,
  providerTruth,
  stripeClient,
  btcpayRequest,
  storePath,
  providerUrl,
} from "./providers.mjs";
export async function createCheckout(body, providers = {}, cfg = config()) {
  check(cfg.enabled, "Donations unavailable", 503);
  const input = validateCheckout(body, cfg);
  check(
    input.provider === "stripe" ? cfg.stripeEnabled : cfg.bitcoinEnabled,
    "Processor unavailable",
    503,
  );
  if (input.provider === "stripe" && !providers.create)
    await assertStripeCurrency(input.currency);
  if (input.provider === "btcpay" && input.frequency === "monthly")
    check(cfg.bitcoinMonthlyEnabled, "Bitcoin monthly unavailable", 503);
  const hash = tokenHash(
    JSON.stringify({
      ...input,
      avatarDigest: providers.avatarData
        ? tokenHash(providers.avatarData)
        : null,
    }),
  );
  // A random UUIDv4 Idempotency-Key is a replay capability, never a public donation ID.
  // Bind it to the entire normalized request; encrypt replay secrets at rest.
  const attempt = await transaction(async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      input.idempotencyKey,
    ]);
    const prior = (
      await db.query(
        "SELECT * FROM donations WHERE idempotency_key=$1 FOR UPDATE",
        [input.idempotencyKey],
      )
    ).rows[0];
    if (prior) {
      check(
        prior.request_hash === hash,
        "Idempotency key reused with different input",
        409,
      );
      const credentials = unseal(prior.capability_ciphertext);
      if (prior.checkout_ciphertext)
        return { replay: unseal(prior.checkout_ciphertext) };
      if (
        prior.provider === "btcpay" ||
        Date.now() - new Date(prior.created_at).getTime() > 23 * 3600000
      )
        return {
          replay: {
            id: prior.id,
            ...credentials,
            provider: prior.provider,
            status: prior.status,
            creationState: "uncertain",
          },
        };
      return { id: prior.id, ...credentials };
    }
    const id = randomUUID(),
      token = newToken(),
      manageToken = newToken();
    await db.query(
      `INSERT INTO donations(id,idempotency_key,request_hash,provider,frequency,currency,amount,locale,donor_email,donor_name,organization,comment,newsletter_consent,public_consent,status_token_hash,manage_token_hash,capability_ciphertext,creation_state) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'creating')`,
      [
        id,
        input.idempotencyKey,
        hash,
        input.provider,
        input.frequency,
        input.currency,
        input.amount,
        input.locale,
        input.email,
        input.direct
          ? null
          : [input.firstName, input.lastName].filter(Boolean).join(" ") || null,
        input.organization,
        input.comment,
        input.newsletterConsent,
        input.publicConsent,
        tokenHash(token),
        tokenHash(manageToken),
        seal({ token, manageToken }),
      ],
    );
    if (input.publicConsent) {
      let avatarId = null;
      if (providers.avatarData) {
        check(
          Buffer.isBuffer(providers.avatarData) &&
            providers.avatarData.length <= 524288,
          "Invalid processed avatar",
        );
        avatarId = randomUUID();
        await db.query(
          "INSERT INTO donation_avatars(id,donation_id,data) VALUES($1,$2,$3)",
          [avatarId, id, providers.avatarData],
        );
      }
      await db.query(
        "INSERT INTO donation_profiles(id,donation_id,name,url,kind,avatar_id) VALUES($1,$2,$3,$4,$5,$6)",
        [
          randomUUID(),
          id,
          input.publicProfile.name,
          input.publicProfile.url,
          input.publicProfile.kind || "person",
          avatarId,
        ],
      );
    }
    return { id, token, manageToken };
  });
  if (attempt.replay) return attempt.replay;
  const { id, token, manageToken } = attempt;
  // 'creating' is committed BEFORE the network call. A crash cannot blind-repeat BTC.
  try {
    const created = await (
      providers.create ||
      ((d) => (d.provider === "stripe" ? stripeCreate(d) : btcpayCreate(d)))
    )({ ...input, id });
    check(created?.providerId, "Processor returned invalid checkout", 503);
    const output = JSON.parse(
      JSON.stringify({
        id,
        token,
        manageToken,
        provider: input.provider,
        status: "pending",
        method: input.method || null,
        clientSecret: created.clientSecret,
        checkoutUrl: created.checkoutUrl,
      }),
    );
    const finalized = await pool().query(
      "UPDATE donations SET creation_state='created',provider_id=$2,checkout_url=$3,offering_id=$4,plan_id=$5,checkout_ciphertext=$6,updated_at=now() WHERE id=$1 AND (provider_id IS NULL OR provider_id=$2)",
      [
        id,
        created.providerId,
        created.checkoutUrl || null,
        created.offeringId || null,
        created.planId || null,
        seal(output),
      ],
    );
    check(finalized.rowCount === 1, "Checkout association conflict", 503);
    return output;
  } catch (error) {
    // A silent catch here left support guessing: record why the processor refused,
    // without the payload (it carries donor data) or the key.
    console.error("donation checkout failed", {
      id,
      provider: input.provider,
      method: input.method,
      type: error?.type,
      code: error?.code,
      statusCode: error?.statusCode,
      message: typeof error?.message === "string" ? error.message.slice(0, 300) : undefined,
    });
    await pool().query(
      "UPDATE donations SET creation_state='uncertain',updated_at=now() WHERE id=$1 AND provider_id IS NULL",
      [id],
    );
    return {
      id,
      token,
      manageToken,
      provider: input.provider,
      status: "pending",
      creationState: "uncertain",
    };
  }
}
export async function getDonation(id, token, manage = false) {
  check(
    typeof id === "string" &&
      /^[a-f0-9-]{36}$/i.test(id) &&
      typeof token === "string" &&
      token.length <= 100,
    "Not found",
    404,
  );
  const row = (
    await pool().query(
      `SELECT * FROM donations WHERE id=$1 AND ${manage ? "manage_token_hash" : "status_token_hash"}=$2`,
      [id, tokenHash(token)],
    )
  ).rows[0];
  check(row, "Not found", 404);
  return row;
}
export async function applyTruth(db, d, truth) {
  check(
    [
      "pending",
      "paid",
      "expired",
      "failed",
      "cancelled",
      "partial",
      "late",
      "confirming",
      "processing",
    ].includes(truth.status),
    "Invalid processor state",
    503,
  );
  // Processor APIs are read under row lock, not event payloads or redirect parameters.
  await db.query(
    `UPDATE donations SET status=$2,recurring_status=$3,customer_id=COALESCE($4,customer_id),subscription_id=COALESCE($5,subscription_id),invoice_id=COALESCE($6,invoice_id),paid_at=CASE WHEN $2='paid' THEN COALESCE(paid_at,now()) ELSE paid_at END,cancellation_scheduled=$7,last_checked_at=now(),updated_at=now() WHERE id=$1`,
    [
      d.id,
      truth.status,
      truth.recurringStatus || null,
      truth.customerId || null,
      truth.subscriptionId || null,
      truth.invoiceId || null,
      truth.cancellationScheduled === true,
    ],
  );
  if (truth.status === "paid" && !d.paid_at) {
    if (d.donor_email)
      await enqueue(db, "confirmation", `paid:${d.id}`, d.id, {
        email: d.donor_email,
        locale: d.locale,
        // The message names the amount and how the gift renews.
        amount: d.amount,
        currency: d.currency,
        frequency: d.frequency,
        provider: d.provider,
      });
    if (d.public_consent && d.frequency === "monthly") {
      await db.query(
        "UPDATE donation_profiles SET state='pending',updated_at=now() WHERE donation_id=$1 AND state='awaiting_payment'",
        [d.id],
      );
      if (d.donor_email)
        await enqueue(db, "recognition", `recognition:${d.id}`, d.id, {
          email: d.donor_email,
          locale: d.locale,
        });
    }
    if (d.newsletter_consent && d.donor_email)
      await enqueue(db, "newsletter", `newsletter:${d.id}`, d.id, {
        email: d.donor_email,
        name: d.donor_name,
        locale: d.locale,
      });
  }
  if (d.frequency === "monthly")
    await db.query(
      "UPDATE donation_profiles SET activity=$2,updated_at=now() WHERE donation_id=$1",
      [d.id, supporterActivity(truth)],
    );
  if (truth.cancellationScheduled && !d.cancellation_scheduled && d.donor_email)
    await enqueue(
      db,
      "cancellation-scheduled",
      `cancel-scheduled:${d.id}`,
      d.id,
      { email: d.donor_email, locale: d.locale },
    );
  if (
    truth.recurringStatus === "cancelled" &&
    d.recurring_status !== "cancelled" &&
    d.donor_email
  )
    await enqueue(db, "cancellation", `cancelled:${d.id}`, d.id, {
      email: d.donor_email,
      locale: d.locale,
    });
}
export async function refreshDonation(id, truthFn = providerTruth) {
  return transaction(async (db) => {
    const d = (
      await db.query("SELECT * FROM donations WHERE id=$1 FOR UPDATE", [id])
    ).rows[0];
    check(d, "Not found", 404);
    if (!d.provider_id) return d;
    const truth = await truthFn(d);
    await applyTruth(db, d, truth);
    return {
      ...d,
      status: truth.status,
      recurring_status: truth.recurringStatus,
      cancellation_scheduled: truth.cancellationScheduled === true,
    };
  });
}
export async function processEvent(
  provider,
  eventId,
  id,
  truthFn = providerTruth,
  recoveryId = null,
) {
  return transaction(async (db) => {
    const d = (
      await db.query(
        "SELECT * FROM donations WHERE id=$1 AND provider=$2 FOR UPDATE",
        [id, provider],
      )
    ).rows[0];
    check(d, "Donation not yet available", 503);
    const inserted = await db.query(
      "INSERT INTO donation_webhook_events(provider,event_id,donation_id) VALUES($1,$2,$3) ON CONFLICT DO NOTHING RETURNING event_id",
      [provider, eventId, id],
    );
    if (!inserted.rowCount) return { duplicate: true };
    if (recoveryId)
      check(!d.provider_id || d.provider_id === recoveryId, "Checkout association conflict", 503);
    check(d.provider_id || recoveryId, "Checkout not yet available", 503);
    // Validate the canonical processor object against the locked local donation
    // before writing any association. Failure rolls back event deduplication too.
    const candidate = d.provider_id ? d : { ...d, provider_id: recoveryId };
    const truth = await truthFn(candidate);
    if (!d.provider_id)
      await db.query(
        "UPDATE donations SET provider_id=$2,creation_state='created',updated_at=now() WHERE id=$1",
        [d.id, recoveryId],
      );
    await applyTruth(db, d, truth);
    return { duplicate: false };
  });
}
export async function manageDonation(
  { id, token, action, profile },
  providers = {},
) {
  const d = await getDonation(id, token, true);
  const stateStamp = new Date(d.updated_at || d.created_at || Date.now())
    .toISOString();
  if (action === "portal") {
    check(
      d.frequency === "monthly" && d.customer_id,
      "Subscription unavailable",
      409,
    );
    if (d.provider === "stripe") {
      const portal = await (
        providers.stripe || stripeClient()
      ).billingPortal.sessions.create({
        customer: d.customer_id,
        return_url: `${config().origin}/donate/preview`,
      });
      return { url: portal.url };
    }
    const portal = await (providers.btcpay || btcpayRequest)(
      "/subscriber-portal",
      {
        method: "POST",
        body: {
          storeId: process.env.BTCPAY_STORE_ID,
          offeringId: d.offering_id,
          customerSelector: d.customer_id,
          durationMinutes: 15,
        },
      },
    );
    return { url: providerUrl(portal.url) };
  }
  if (action === "cancel") {
    check(
      d.frequency === "monthly" && d.customer_id,
      "Subscription unavailable",
      409,
    );
    if (d.provider === "stripe")
      await (providers.stripe || stripeClient()).subscriptions.update(
        d.subscription_id,
        { cancel_at_period_end: true },
        // Keyed by the subscription state at the moment of the request: a repeat
        // click on the same state stays idempotent, while a cancellation after
        // the donor resumed gets its own key instead of Stripe replaying the old
        // response and leaving the subscription renewing.
        { idempotencyKey: `cancel:${d.id}:${stateStamp}` },
      );
    else
      await (providers.btcpay || btcpayRequest)(
        `${storePath()}/offerings/${encodeURIComponent(d.offering_id)}/subscribers/${encodeURIComponent(d.customer_id)}/suspend`,
        { method: "POST", body: { reason: "Donor cancelled manual pledge" } },
      );
    const refreshed = await refreshDonation(
      d.id,
      providers.truth || providerTruth,
    );
    if (d.provider === "stripe")
      check(
        refreshed?.cancellation_scheduled === true ||
          refreshed?.recurring_status === "cancelled",
        "Cancellation not applied",
        409,
      );
    return { status: "cancellation_requested" };
  }
  check(
    ["remove-public", "update-public", "opt-in-public"].includes(action),
    "Invalid action",
  );
  // Consent given at checkout is one path in, not the only one. A donor who
  // skipped the box can still ask to be listed later from the management page;
  // the request is consent, and the profile enters review like any other.
  if (action === "opt-in-public") {
    check(d.frequency === "monthly", "Only a monthly gift can be listed", 409);
    check(!d.public_consent, "Already listed", 409);
    return transaction(async (db) => {
      await db.query("SELECT id FROM donations WHERE id=$1 FOR UPDATE", [id]);
      const name = text(profile?.name, 100, true),
        url = safeUrl(profile?.url);
      let avatarId = profile?.avatarId || null;
      if (avatarId)
        check(
          (
            await db.query(
              "SELECT id FROM donation_avatars WHERE id=$1 AND donation_id=$2",
              [avatarId, id],
            )
          ).rowCount,
          "Invalid avatar",
        );
      const paidAt = (
        await db.query("SELECT paid_at FROM donations WHERE id=$1 FOR UPDATE", [id])
      ).rows[0]?.paid_at;
      await db.query(
        "UPDATE donations SET public_consent=true,updated_at=now() WHERE id=$1",
        [id],
      );
      const existing = await db.query(
        "SELECT id FROM donation_profiles WHERE donation_id=$1",
        [id],
      );
      if (existing.rowCount)
        await db.query(
          "UPDATE donation_profiles SET name=$2,url=$3,avatar_id=$4,state=CASE WHEN $5 THEN 'pending' ELSE 'awaiting_payment' END,activity='active',updated_at=now() WHERE donation_id=$1",
          [id, name, url, avatarId, !!paidAt],
        );
      else
        await db.query(
          "INSERT INTO donation_profiles(id,donation_id,name,url,kind,avatar_id,state) VALUES($1,$2,$3,$4,$5,$6,$7)",
          [
            randomUUID(),
            id,
            name,
            url,
            profile?.kind === "organization" ? "organization" : "person",
            avatarId,
            paidAt ? "pending" : "awaiting_payment",
          ],
        );
      await db.query(
        "INSERT INTO donation_audit(profile_id,actor,action) SELECT id,$2,$3 FROM donation_profiles WHERE donation_id=$1",
        [id, `donor:${id}`, "grant-consent"],
      );
      return { status: "pending" };
    });
  }
  return transaction(async (db) => {
    await db.query("SELECT id FROM donations WHERE id=$1 FOR UPDATE", [id]);
    if (action === "remove-public") {
      await db.query(
        "UPDATE donations SET public_consent=false,updated_at=now() WHERE id=$1",
        [id],
      );
      await db.query(
        "UPDATE donation_profiles SET state='removed',updated_at=now() WHERE donation_id=$1",
        [id],
      );
      await db.query(
        "INSERT INTO donation_audit(profile_id,actor,action) SELECT id,$2,$3 FROM donation_profiles WHERE donation_id=$1",
        [id, `donor:${id}`, "withdraw-consent"],
      );
      return { status: "removed" };
    }
    check(
      d.frequency === "monthly" && d.public_consent,
      "Recognition not authorized",
      403,
    );
    const name = text(profile?.name, 100, true),
      url = safeUrl(profile?.url);
    // Three distinct meanings: no key keeps the current picture, `null` asks to
    // remove it, an id replaces it. Treating a missing key as `null` wiped the
    // avatar of a donor whose upload never reached the request.
    const touchesAvatar =
      profile !== undefined &&
      profile !== null &&
      Object.prototype.hasOwnProperty.call(profile, "avatarId");
    const avatarId = touchesAvatar ? profile.avatarId || null : null;
    if (avatarId)
      check(
        (
          await db.query(
            "SELECT id FROM donation_avatars WHERE id=$1 AND donation_id=$2",
            [avatarId, id],
          )
        ).rowCount,
        "Invalid avatar",
      );
    // Settlement can commit between the read above and this lock; the row we
    // hold is the authority, otherwise an edit can push a paid donor back to
    // awaiting_payment and the profile never becomes visible again.
    const paidAt = (
      await db.query("SELECT paid_at FROM donations WHERE id=$1 FOR UPDATE", [id])
    ).rows[0]?.paid_at;
    await db.query(
      touchesAvatar
        ? "UPDATE donation_profiles SET name=$2,url=$3,avatar_id=$4,state=CASE WHEN $5 THEN 'pending' ELSE 'awaiting_payment' END,updated_at=now() WHERE donation_id=$1"
        : "UPDATE donation_profiles SET name=$2,url=$3,state=CASE WHEN $4 THEN 'pending' ELSE 'awaiting_payment' END,updated_at=now() WHERE donation_id=$1",
      touchesAvatar ? [id, name, url, avatarId, !!paidAt] : [id, name, url, !!paidAt],
    );
    return { status: "pending" };
  });
}
/** The wall lists people while the monthly support they paid for is running.
 * A profile whose paid period ended stays in the database as history, not on
 * the public page.
 */
export const PUBLIC_SUPPORTERS_SQL =
  "SELECT p.id,p.name,p.kind,p.url AS link,CASE WHEN p.avatar_id IS NOT NULL THEN '/api/donations/avatars/'||p.avatar_id ELSE NULL END AS avatar,p.activity,'approved' AS status FROM donation_profiles p JOIN donations d ON d.id=p.donation_id WHERE p.state='approved' AND p.activity='active' AND d.public_consent=true AND d.frequency='monthly' AND d.paid_at IS NOT NULL ORDER BY p.created_at LIMIT 500";
export async function listSupporters() {
  return (await pool().query(PUBLIC_SUPPORTERS_SQL)).rows;
}
/** Cancelling schedules the exit; the profile leaves the wall when the paid
 * period actually ends, which is what the processor reports.
 */
export function supporterActivity(truth) {
  return truth.recurringStatus === "active" && truth.status === "paid"
    ? "active"
    : "past";
}
