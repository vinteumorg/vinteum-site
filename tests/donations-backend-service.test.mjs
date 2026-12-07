import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { pool, migrate } from "../src/lib/donations/db.mjs";
import {
  deliverOutbox,
} from "../src/lib/donations/jobs.mjs";
import {
  createCheckout,
  refreshDonation,
  getDonation,
  processEvent,
  manageDonation,
} from "../src/lib/donations/service.mjs";
const enabled = !!process.env.DONATIONS_DATABASE_URL;
const cfg = {
  enabled: true,
  origin: "https://example.org",
  stripeEnabled: true,
  bitcoinEnabled: true,
  bitcoinMonthlyEnabled: true,
  currencies: {
    USD: { min: 500, max: 10000000 },
    BRL: { min: 500, max: 10000000 },
  },
};
const make = () => ({
  provider: "stripe",
  frequency: "monthly",
  currency: "USD",
  amount: 1000,
  email: "alice@example.org",
  firstName: "Alice",
  lastName: "Doe",
  publicConsent: true,
  publicProfile: { name: "Pseudonym", url: "https://example.org" },
  idempotencyKey: randomUUID(),
});
const provider = {
  create: async (d) => ({ providerId: `cs_${d.id}`, clientSecret: "secret" }),
  truth: async () => ({
    status: "paid",
    recurringStatus: "active",
    customerId: "cus_test",
    subscriptionId: "sub_test",
  }),
};
test.before(async () => {
  if (enabled) await migrate();
});
test(
  "real persistence: payment confirmation gates moderation; tokens deny disclosure; duplicate event serializes",
  { skip: !enabled },
  async () => {
    const created = await createCheckout(make(), provider, cfg);
    assert.equal(created.status, "pending");
    assert.equal(
      (
        await pool().query(
          "select state from donation_profiles where donation_id=$1",
          [created.id],
        )
      ).rows[0].state,
      "awaiting_payment",
    );
    await assert.rejects(
      () => getDonation(created.id, "invalid"),
      (e) => e.status === 404,
    );
    const eventId = randomUUID();
    await Promise.all(
      Array.from({ length: 4 }, () =>
        processEvent("stripe", eventId, created.id, provider.truth),
      ),
    );
    assert.equal((await getDonation(created.id, created.token)).status, "paid");
    assert.equal(
      (
        await pool().query(
          "select state from donation_profiles where donation_id=$1",
          [created.id],
        )
      ).rows[0].state,
      "pending",
    );
    assert.equal(
      (
        await pool().query(
          "select * from donation_webhook_events where event_id=$1",
          [eventId],
        )
      ).rowCount,
      1,
    );
    assert.equal(
      (
        await pool().query(
          "select * from donation_outbox where donation_id=$1 and kind='confirmation'",
          [created.id],
        )
      ).rowCount,
      1,
    );
    await refreshDonation(created.id, async () => ({
      status: "paid",
      recurringStatus: "past_due",
    }));
    assert.equal(
      (
        await pool().query(
          "select activity from donation_profiles where donation_id=$1",
          [created.id],
        )
      ).rows[0].activity,
      "past",
    );
  },
);
test(
  "checkout key does not disclose existing tokens; changed request rejects; provider create only once",
  { skip: !enabled },
  async () => {
    const input = make();
    let calls = 0;
    const p = {
      ...provider,
      create: async (d) => {
        calls++;
        return provider.create(d);
      },
    };
    const first = await createCheckout(input, p, cfg);
    await assert.rejects(
      () => createCheckout({ ...input, amount: 2000 }, p, cfg),
      (e) => e.status === 409,
    );
    assert.deepEqual(await createCheckout(input, p, cfg), first);
    assert.equal(calls, 1);
    assert.equal((await getDonation(first.id, first.token)).status, "pending");
  },
);
test(
  "private and once gifts never create public candidate",
  { skip: !enabled },
  async () => {
    const created = await createCheckout(
      {
        ...make(),
        frequency: "once",
        publicConsent: false,
        publicProfile: undefined,
      },
      provider,
      cfg,
    );
    await refreshDonation(created.id, provider.truth);
    assert.equal(
      (
        await pool().query(
          "select * from donation_profiles where donation_id=$1",
          [created.id],
        )
      ).rowCount,
      0,
    );
  },
);
test(
  "remove-public withdraws consent and records donor removal",
  { skip: !enabled },
  async () => {
    const created = await createCheckout(make(), provider, cfg);
    await refreshDonation(created.id, provider.truth);
    await manageDonation({
      id: created.id,
      token: created.manageToken,
      action: "remove-public",
    });
    assert.equal(
      (
        await pool().query("select public_consent from donations where id=$1", [
          created.id,
        ])
      ).rows[0].public_consent,
      false,
    );
    assert.equal(
      (
        await pool().query(
          "select state from donation_profiles where donation_id=$1",
          [created.id],
        )
      ).rows[0].state,
      "removed",
    );
  },
);
test(
  "confirmation email recovers a management capability in fragment, never query or plaintext storage",
  { skip: !enabled },
  async () => {
    process.env.DONATIONS_ORIGIN = "https://example.org";
    process.env.RESEND_API_KEY = "test";
    process.env.RESEND_FROM_EMAIL = "donations@example.org";
    const d = await createCheckout(make(), provider, cfg);
    await refreshDonation(d.id, provider.truth);
    const row = (
      await pool().query(
        "SELECT * FROM donation_outbox WHERE donation_id=$1 AND kind='confirmation'",
        [d.id],
      )
    ).rows[0];
    let message;
    const original = global.fetch;
    global.fetch = async (_url, o) => {
      message = JSON.parse(o.body);
      return new Response("{}");
    };
    try {
      await deliverOutbox(row);
    } finally {
      global.fetch = original;
    }
    assert(
      message.text.includes(`/donate/manage#id=${d.id}&token=${d.manageToken}`),
    );
    assert(!JSON.stringify(row.payload).includes(d.manageToken));
  },
);
test(
  "cancel requests provider change, scheduled state remains paid until canonical cancellation",
  { skip: !enabled },
  async () => {
    const d = await createCheckout(make(), provider, cfg);
    await refreshDonation(d.id, provider.truth);
    let update;
    await manageDonation(
      { id: d.id, token: d.manageToken, action: "cancel" },
      {
        stripe: {
          subscriptions: {
            update: async (...args) => {
              update = args;
            },
          },
        },
        truth: async () => ({
          status: "paid",
          recurringStatus: "active",
          cancellationScheduled: true,
        }),
      },
    );
    assert.equal(update[1].cancel_at_period_end, true);
    assert.equal((await getDonation(d.id, d.token)).status, "paid");
    assert.equal(
      (
        await pool().query(
          "SELECT * FROM donation_outbox WHERE donation_id=$1 AND kind='cancellation'",
          [d.id],
        )
      ).rowCount,
      0,
    );
    assert.equal(
      (
        await pool().query(
          "SELECT * FROM donation_outbox WHERE donation_id=$1 AND kind='cancellation-scheduled'",
          [d.id],
        )
      ).rowCount,
      1,
    );
    await refreshDonation(d.id, async () => ({
      status: "cancelled",
      recurringStatus: "cancelled",
    }));
    assert.equal((await getDonation(d.id, d.token)).status, "cancelled");
  },
);
test("donor newsletter requests signed ownership confirmation without reading or changing Ghost preferences", async () => {
  process.env.GHOST_URL = "https://ghost.example.org";
  process.env.GHOST_ADMIN_API_KEY = "test:" + "ab".repeat(32);
  process.env.DONATIONS_GHOST_NEWSLETTER_ID = "6a441fc292d52a06b5b2ac07";
  process.env.NEWSLETTER_CONFIRM_SECRET = "a".repeat(48);
  process.env.RESEND_API_KEY = "re_test_fake";
  process.env.RESEND_FROM_EMAIL = "test@example.org";
  process.env.NEXT_PUBLIC_SITE_URL = "https://site.test";
  const writes = [];
  const original = global.fetch;
  global.fetch = async (url, o) => {
    assert.equal(new URL(url).hostname, "api.resend.com", "no Ghost access before proof, including globally unsubscribed members");
    writes.push({ body: JSON.parse(o.body), headers: o.headers });
    return Response.json({ id: "accepted-test" });
  };
  try {
    await deliverOutbox({kind:"newsletter", dedupe_key:"newsletter:test",payload:{email:"test@example.org",name:"Test",organization:"private-org",message:"private-message",amount:5000}});
    assert.equal(writes.length, 1);
    const token = new URL(writes[0].body.text.match(/https:\/\/site.test\/api\/newsletter\/confirm\?token=\S+/)[0]).searchParams.get("token");
    const {verifyConfirmation} = await import("../src/lib/newsletter/confirmation-core.mjs");
    const data=verifyConfirmation(token);
    assert.equal(data.email,"test@example.org"); assert.equal(data.name,"Test");
    assert.deepEqual(data.newsletters,[process.env.DONATIONS_GHOST_NEWSLETTER_ID]);
    assert.doesNotMatch(Buffer.from(token.split('.')[0],'base64url').toString(),/private-org|private-message|amount/);
    assert.equal(new Headers(writes[0].headers).get('idempotency-key'), 'donations/newsletter:test');
  } finally { global.fetch = original; }
});
test.after(async () => {
  if (enabled) await pool().end();
});

test(
  "a donor who skipped the box can opt in later from the management page",
  { skip: !enabled },
  async () => {
    const created = await createCheckout(
      { ...make(), publicConsent: false, publicProfile: undefined },
      provider,
      cfg,
    );
    await refreshDonation(created.id, provider.truth);
    assert.equal(
      (
        await pool().query("select count(*)::int as n from donation_profiles where donation_id=$1", [
          created.id,
        ])
      ).rows[0].n,
      0,
    );
    const result = await manageDonation({
      id: created.id,
      token: created.manageToken,
      action: "opt-in-public",
      profile: { name: "Late Pseudonym", url: "https://example.org/late" },
    });
    assert.equal(result.status, "pending");
    assert.equal(
      (await pool().query("select public_consent from donations where id=$1", [created.id]))
        .rows[0].public_consent,
      true,
    );
    const profile = (
      await pool().query(
        "select name,state,activity from donation_profiles where donation_id=$1",
        [created.id],
      )
    ).rows[0];
    assert.equal(profile.name, "Late Pseudonym");
    // The monthly gift is paid in this fixture, so the profile waits for review.
    assert.equal(profile.state, "pending");
    assert.equal(profile.activity, "active");
    assert.equal(
      (
        await pool().query(
          "select count(*)::int as n from donation_audit a join donation_profiles p on p.id=a.profile_id where p.donation_id=$1 and a.action='grant-consent'",
          [created.id],
        )
      ).rows[0].n,
      1,
    );
    await assert.rejects(
      () =>
        manageDonation({
          id: created.id,
          token: created.manageToken,
          action: "opt-in-public",
          profile: { name: "Again" },
        }),
      /Already listed/,
    );
  },
);

test(
  "opting in needs consent to be missing and a monthly gift",
  { skip: !enabled },
  async () => {
    const once = await createCheckout(
      { ...make(), frequency: "once", publicConsent: false, publicProfile: undefined },
      provider,
      cfg,
    );
    await refreshDonation(once.id, provider.truth);
    await assert.rejects(
      () =>
        manageDonation({
          id: once.id,
          token: once.manageToken,
          action: "opt-in-public",
          profile: { name: "One off" },
        }),
      /Only a monthly gift can be listed/,
    );
    const listed = await createCheckout(make(), provider, cfg);
    await refreshDonation(listed.id, provider.truth);
    await assert.rejects(
      () =>
        manageDonation({
          id: listed.id,
          token: listed.manageToken,
          action: "opt-in-public",
          profile: { name: "Duplicate" },
        }),
      /Already listed/,
    );
  },
);

test(
  "editing a profile keeps the stored picture unless the request says otherwise",
  { skip: !enabled },
  async () => {
    const created = await createCheckout(make(), provider, cfg);
    await refreshDonation(created.id, provider.truth);
    const avatarId = randomUUID();
    await pool().query(
      "insert into donation_avatars(id,donation_id,data) values($1,$2,$3)",
      [avatarId, created.id, Buffer.from("stored raster")],
    );
    // Attach it, the way the manage page does after an upload.
    await manageDonation({
      id: created.id,
      token: created.manageToken,
      action: "update-public",
      profile: { name: "With picture", url: "", avatarId },
    });
    assert.equal(
      (
        await pool().query(
          "select avatar_id from donation_profiles where donation_id=$1",
          [created.id],
        )
      ).rows[0].avatar_id,
      avatarId,
    );
    // A later name-only edit must not clear it.
    await manageDonation({
      id: created.id,
      token: created.manageToken,
      action: "update-public",
      profile: { name: "Renamed only", url: "" },
    });
    const kept = (
      await pool().query(
        "select name,avatar_id from donation_profiles where donation_id=$1",
        [created.id],
      )
    ).rows[0];
    assert.equal(kept.name, "Renamed only");
    assert.equal(kept.avatar_id, avatarId);
    // An explicit null still removes it.
    await manageDonation({
      id: created.id,
      token: created.manageToken,
      action: "update-public",
      profile: { name: "Renamed only", url: "", avatarId: null },
    });
    assert.equal(
      (
        await pool().query(
          "select avatar_id from donation_profiles where donation_id=$1",
          [created.id],
        )
      ).rows[0].avatar_id,
      null,
    );
  },
);

test(
  "an uploaded picture reaches the wall and a text-only edit keeps it",
  { skip: !enabled },
  async () => {
    const { saveAvatar, publicAvatar } = await import("../src/lib/donations/images.mjs");
    const { default: sharp } = await import("sharp");
    const created = await createCheckout(make(), provider, cfg);
    await refreshDonation(created.id, provider.truth);
    const png = await sharp({
      create: { width: 64, height: 64, channels: 3, background: "#0b0b0b" },
    })
      .png()
      .toBuffer();
    const { avatarId } = await saveAvatar(
      created.id,
      created.manageToken,
      png,
      "image/png",
    );
    await manageDonation({
      id: created.id,
      token: created.manageToken,
      action: "update-public",
      profile: { name: "Com foto", url: "", avatarId },
    });
    // Approve, as the panel does, then the public image must resolve.
    await pool().query(
      "update donation_profiles set state='approved' where donation_id=$1",
      [created.id],
    );
    const image = await publicAvatar(avatarId);
    assert.ok(Buffer.isBuffer(image) && image.length > 0);
    await manageDonation({
      id: created.id,
      token: created.manageToken,
      action: "update-public",
      profile: { name: "Com foto, nome novo", url: "" },
    });
    assert.equal(
      (
        await pool().query(
          "select avatar_id from donation_profiles where donation_id=$1",
          [created.id],
        )
      ).rows[0].avatar_id,
      avatarId,
    );
  },
);

test(
  "a picture can be uploaded before consent, which is what opting in needs",
  { skip: !enabled },
  async () => {
    const { saveAvatar } = await import("../src/lib/donations/images.mjs");
    const { default: sharp } = await import("sharp");
    const png = await sharp({
      create: { width: 48, height: 48, channels: 3, background: "#123456" },
    })
      .png()
      .toBuffer();
    const waiting = await createCheckout(
      { ...make(), publicConsent: false, publicProfile: undefined },
      provider,
      cfg,
    );
    await refreshDonation(waiting.id, provider.truth);
    const uploaded = await saveAvatar(waiting.id, waiting.manageToken, png, "image/png");
    assert.match(uploaded.avatarId, /^[a-f0-9-]{36}$/i);
    // Opting in then uses that picture and nothing is public until approval.
    await manageDonation({
      id: waiting.id,
      token: waiting.manageToken,
      action: "opt-in-public",
      profile: { name: "Com foto", url: "", avatarId: uploaded.avatarId },
    });
    assert.equal(
      (
        await pool().query(
          "select avatar_id,state from donation_profiles where donation_id=$1",
          [waiting.id],
        )
      ).rows[0].avatar_id,
      uploaded.avatarId,
    );
    // A one-off gift still cannot upload anything.
    const once = await createCheckout(
      { ...make(), frequency: "once", publicConsent: false, publicProfile: undefined },
      provider,
      cfg,
    );
    await refreshDonation(once.id, provider.truth);
    await assert.rejects(
      () => saveAvatar(once.id, once.manageToken, png, "image/png"),
      /Recognition not authorized/,
    );
  },
);
