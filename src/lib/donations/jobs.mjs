import { unseal } from "./secrets.mjs";
import { randomUUID, createHmac } from "node:crypto";
import { check, email, text, tokenHash } from "./core.mjs";
import { pool, transaction, enqueue } from "./db.mjs";
import { refreshDonation } from "./service.mjs";
export async function submitMajorGift(body) {
  check(body && typeof body === "object", "Invalid body");
  if (body.website) return { ok: true };
  check(process.env.DONATIONS_MAJOR_GIFTS_TO_EMAIL, "Major gifts unavailable", 503);
  const payload = {
    name: text(
      body.name || `${body.firstName || ""} ${body.lastName || ""}`,
      200,
      true,
    ),
    email: email(body.email),
    organization: text(body.organization, 200),
    message: text(body.message, 5000, true),
    locale: body.locale === "pt" || body.locale === "BR" ? "pt" : "en",
  };
  const hash = tokenHash(JSON.stringify(payload));
  await transaction(async (db) => {
    const row = await db.query(
      "INSERT INTO donation_major_gifts(id,request_hash) VALUES($1,$2) ON CONFLICT(request_hash) DO NOTHING RETURNING id",
      [randomUUID(), hash],
    );
    if (row.rowCount)
      await enqueue(db, "major-gift", `major:${hash}`, null, payload);
  });
  return { ok: true };
}
/** Donor-facing mail: plain text, no tracking, no marketing, one clear action. */
const copy = {
  en: {
    "cancellation-scheduled": [
      "Your monthly support is scheduled to end",
      "Your monthly contribution stays active until the end of the current paid period, then stops. Nothing else is needed from you.",
    ],
    confirmation: [
      "Thank you — your donation to Vinteum is confirmed",
      "Your {amount} donation is confirmed. Thank you.\n\nVinteum funds open-source Bitcoin developers in Brazil and Latin America: protocol work, audits, and the people who maintain the tools everyone builds on.\n\n{renewal}",
    ],
    recognition: [
      "We received your request to appear as a supporter",
      "Your optional public profile is in review. It goes on the supporters page only after a moderator approves it, and you can withdraw it at any time from your management link.",
    ],
    cancellation: [
      "Your monthly support has ended",
      "Your monthly contribution has ended. Thank you for supporting open-source Bitcoin development, and you are welcome back whenever it makes sense for you.",
    ],
  },
  pt: {
    "cancellation-scheduled": [
      "Seu apoio mensal tem data para encerrar",
      "Sua contribuição mensal segue ativa até o fim do período pago atual e depois para. Você não precisa fazer mais nada.",
    ],
    confirmation: [
      "Obrigado — sua doação para a Vinteum foi confirmada",
      "Sua doação de {amount} está confirmada. Obrigado.\n\nA Vinteum financia desenvolvedores de Bitcoin open source no Brasil e na América Latina: trabalho de protocolo, auditorias e as pessoas que mantêm as ferramentas em que todo mundo se apoia.\n\n{renewal}",
    ],
    recognition: [
      "Recebemos seu pedido para aparecer como apoiador",
      "Seu perfil público opcional está em revisão. Ele só entra na página de apoiadores depois que um moderador aprova, e você pode retirar a qualquer momento pelo seu link de gestão.",
    ],
    cancellation: [
      "Seu apoio mensal foi encerrado",
      "Sua contribuição mensal terminou. Obrigado por apoiar o desenvolvimento open source de Bitcoin, e a porta fica aberta para quando fizer sentido.",
    ],
  },
};

/** Renewal wording differs by rail: card renews itself, Bitcoin needs a payment. */
function renewalLine(payload) {
  if (payload.frequency !== "monthly") return "";
  const pt = payload.locale === "pt";
  return payload.provider === "btcpay"
    ? (pt
        ? "Seu apoio é mensal e você recebe uma fatura nova a cada mês para pagar em Bitcoin."
        : "Your support is monthly and you receive a new invoice each month to pay in Bitcoin.")
    : (pt
        ? "Seu apoio é mensal e renova automaticamente no cartão."
        : "Your support is monthly and renews automatically on your card.");
}

function money(payload) {
  const value = Number(payload.amount || 0) / 100;
  if (!value) return "";
  const formatted = value.toLocaleString(payload.locale === "pt" ? "pt-BR" : "en-US", {
    style: "currency",
    currency: payload.currency || "USD",
  });
  return formatted;
}
/** Best-effort delivery right after a settlement so a receipt does not wait for
 * the next timer tick. Failures are swallowed on purpose: the outbox row stays
 * queued and the timer retries it.
 */
export async function kickOutbox() {
  try {
    await drainOutbox({ limit: 10 });
  } catch {
    /* the scheduled tick owns retries */
  }
}

export async function deliverOutbox(row) {
  if (row.kind === "newsletter") return subscribeNewsletter(row.payload);
  const p = row.payload;
  let subject, content, to, replyTo;
  if (row.kind === "major-gift") {
    subject =
      p.locale === "pt"
        ? "Vinteum — contato para grande doação"
        : "Vinteum — major gift enquiry";
    content = `Name: ${p.name}\nEmail: ${p.email}\nOrganization: ${p.organization || ""}\n\n${p.message}`;
    to = process.env.DONATIONS_MAJOR_GIFTS_TO_EMAIL;
    replyTo = p.email;
  } else {
    const localized = copy[p.locale] || copy.en;
    check(localized[row.kind], "Unknown email type", 503);
    [subject, content] = localized[row.kind];
    content = content
      .replace("{amount}", money(p))
      .replace("{renewal}", renewalLine(p))
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    to = p.email;
  }
  if (row.donation_id) {
    const d = (
      await pool().query(
        "SELECT capability_ciphertext,manage_token_hash FROM donations WHERE id=$1",
        [row.donation_id],
      )
    ).rows[0];
    if (d?.capability_ciphertext) {
      const { manageToken } = unseal(d.capability_ciphertext);
      check(
        tokenHash(manageToken) === d.manage_token_hash,
        "Invalid management capability",
        503,
      );
      const origin = process.env.DONATIONS_ORIGIN;
      check(
        origin && new URL(origin).origin === origin,
        "Mail origin unavailable",
        503,
      );
      content += `\n\n${p.locale === "pt" ? "Gerenciar contribuição" : "Manage contribution"}: ${origin}/donate/manage#id=${row.donation_id}&token=${manageToken}`;
    }
  }
  const from = mailFrom();
  check(process.env.RESEND_API_KEY && from && to, "Email unavailable", 503);
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.RESEND_API_KEY}`,
      "Content-Type": "application/json",
      "Idempotency-Key": `donations/${row.dedupe_key}`,
    },
    body: JSON.stringify({
      from,
      to: [to],
      subject,
      text: content,
      ...(replyTo ? { reply_to: replyTo } : {}),
    }),
    signal: AbortSignal.timeout(12000),
  });
  check(r.ok, "Email delivery failed", 503);
}
/** Donations mail gets its own sender so the site's contact form keeps the
 * address it already uses. Falls back to the site sender when unset.
 */
export function mailFrom(env = process.env) {
  return env.DONATIONS_FROM_EMAIL || env.RESEND_FROM_EMAIL || "";
}
/** True when delivery failed because the transport is not configured at all. */
export function isTransportGap(error) {
  const message = String(error?.message || error || "");
  return (
    message === "Email unavailable" ||
    message === "Newsletter unavailable"
  );
}
export async function drainOutbox({ send = deliverOutbox, limit = 25 } = {}) {
  check(
    Number.isSafeInteger(limit) && limit > 0 && limit <= 100,
    "Invalid batch",
  );
  let sent = 0,
    failed = 0;
  for (let i = 0; i < limit; i++) {
    const item = await transaction(async (db) => {
      const row = (
        await db.query(
          "SELECT * FROM donation_outbox WHERE sent_at IS NULL AND attempts<8 AND available_at<=now() AND (lease_until IS NULL OR lease_until<now()) ORDER BY id FOR UPDATE SKIP LOCKED LIMIT 1",
        )
      ).rows[0];
      if (!row) return null;
      await db.query(
        "UPDATE donation_outbox SET lease_until=now()+interval '2 minutes',attempts=attempts+1 WHERE id=$1",
        [row.id],
      );
      return row;
    });
    if (!item) break;
    try {
      await send(item);
      await pool().query(
        "UPDATE donation_outbox SET sent_at=now(),lease_until=NULL,last_error=NULL,payload=$2 WHERE id=$1",
        [item.id, JSON.stringify({ redacted: true })],
      );
      sent++;
    } catch (error) {
      // A missing transport is a configuration gap, not a bad message: park the
      // row without spending one of its eight attempts, so configuring e-mail
      // later still delivers what was queued instead of losing it.
      const parked = isTransportGap(error);
      await pool().query(
        "UPDATE donation_outbox SET lease_until=NULL,last_error=$3,attempts=attempts-$4,available_at=now()+($2*interval '1 second') WHERE id=$1",
        [
          item.id,
          parked ? 3600 : Math.min(3600, 30 * 2 ** item.attempts),
          parked ? "transport_unconfigured" : "delivery_failed",
          parked ? 1 : 0,
        ],
      );
      failed += parked ? 0 : 1;
    }
  }
  return { sent, failed };
}
/** Durable attempt scheduling prevents poison records starving the queue. Recent
 * terminal records are swept too: refunds and late BTC settlement can miss hooks.
 * Older than 90 days requires explicit operator backfill; monthly stays monitored.
 */
export async function reconcile({ truth, limit = 25, budgetMs = 45000 } = {}) {
  const deadline = Date.now() + budgetMs;
  if (Date.now() > deadline) return { checked: 0, failed: 0 };
  check(
    Number.isSafeInteger(limit) && limit > 0 && limit <= 100,
    "Invalid batch",
  );
  const rows = await transaction(
    async (db) =>
      (
        await db.query(
          `WITH selected AS (
 SELECT id FROM donations WHERE provider_id IS NOT NULL
 AND (frequency='monthly' OR created_at>now()-interval '90 days')
 AND reconcile_after<=now() ORDER BY reconcile_after,created_at
 FOR UPDATE SKIP LOCKED LIMIT $1
 ) UPDATE donations d SET last_attempt_at=now(),reconcile_after=now()+interval '10 minutes'
 FROM selected s WHERE d.id=s.id RETURNING d.id`,
          [limit],
        )
      ).rows,
  );
  let checked = 0,
    failed = 0;
  for (const row of rows) {
    // Leave the rest for the next tick instead of overrunning the request.
    if (Date.now() > deadline) break;
    try {
      const d = await refreshDonation(row.id, truth);
      const seconds =
        d.frequency === "monthly"
          ? 300
          : ["pending", "partial", "late", "confirming", "processing"].includes(
                d.status,
              )
            ? 60
            : 21600;
      await pool().query(
        "UPDATE donations SET reconcile_after=now()+($2*interval '1 second') WHERE id=$1",
        [row.id, seconds],
      );
      checked++;
    } catch {
      await pool().query(
        "UPDATE donations SET reconcile_after=now()+interval '5 minutes' WHERE id=$1",
        [row.id],
      );
      failed++;
    }
  }
  return { checked, failed };
}
export async function runJobs({
  reconcile: reconcilePhase = reconcile,
  drain = drainOutbox,
  prune = () => pool().query(
    "DELETE FROM donation_rate_limits WHERE window_start<now()-interval '2 days'",
  ),
} = {}) {
  // Receipts are what a donor notices; reconciliation is repair work. Deliver
  // first so a slow processor cannot delay or starve the outbox inside the
  // scheduler's request deadline.
  const emails = await drain();
  const reconciliation = await reconcilePhase();
  await prune();
  return { reconciliation, emails };
}
export async function subscribeNewsletter({ email: address, name }) {
  // Same Ghost membership store as /api/newsletter/subscribe; preserve existing choices.
  const base = process.env.GHOST_URL,
    key = process.env.GHOST_ADMIN_API_KEY,
    newsletter = process.env.DONATIONS_GHOST_NEWSLETTER_ID;
  check(base && key && newsletter, "Newsletter unavailable", 503);
  const [kid, secret] = key.split(":");
  check(kid && /^[a-f0-9]+$/i.test(secret), "Newsletter unavailable", 503);
  const now = Math.floor(Date.now() / 1000),
    header = Buffer.from(
      JSON.stringify({ alg: "HS256", typ: "JWT", kid }),
    ).toString("base64url"),
    payload = Buffer.from(
      JSON.stringify({ iat: now, exp: now + 300, aud: "/admin/" }),
    ).toString("base64url"),
    token = `${header}.${payload}.${createHmac("sha256", Buffer.from(secret, "hex")).update(`${header}.${payload}`).digest("base64url")}`;
  const request = async (path, options = {}) => {
    const r = await fetch(`${base.replace(/\/$/, "")}/ghost/api/admin${path}`, {
      method: options.method || "GET",
      headers: {
        Authorization: `Ghost ${token}`,
        "Content-Type": "application/json",
      },
      body: options.body ? JSON.stringify(options.body) : undefined,
      signal: AbortSignal.timeout(12000),
      redirect: "error",
    });
    check(r.ok, "Newsletter request failed", 503);
    return r.json();
  };
  const escaped = address.replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const existing = (
    await request(
      `/members/?filter=${encodeURIComponent(`email:'${escaped}'`)}&include=newsletters`,
    )
  ).members?.[0];
  if (existing) {
    if (existing.subscribed === false) return;
    const ids = (existing.newsletters || []).map((n) => n.id);
    if (!ids.includes(newsletter))
      await request(`/members/${encodeURIComponent(existing.id)}/`, {
        method: "PUT",
        body: {
          members: [
            { newsletters: [...ids, newsletter].map((id) => ({ id })) },
          ],
        },
      });
    return;
  }
  await request("/members/", {
    method: "POST",
    body: {
      members: [
        {
          email: address,
          name,
          subscribed: true,
          newsletters: [{ id: newsletter }],
        },
      ],
    },
  });
}
