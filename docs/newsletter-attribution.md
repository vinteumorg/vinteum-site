# Newsletter signup attribution

## Confirmation and origin

Footer and newsletter-page signups send `email`, optional `name`, selected
`newsletters` (Ghost IDs), the existing `company` honeypot, and an optional
`attribution` object. The server validates/normalizes this request and emails a
signed 48-hour token containing the address, name, newsletter IDs and attribution.
The signature is not encryption: do not add private analytics data to the token.

There are **no Ghost reads or writes before confirmation**. An unconfirmed request
cannot create a placeholder member, attach labels, or enroll Ghost's defaults.
After the recipient opens the signed link, the server looks up their address. Only
when creating a new member does it attach attribution, explicitly passing
`newsletters: []` and `subscribed: false`; then it enrolls the requested newsletters.
An existing member's newsletter IDs are unioned with the requested IDs, not replaced.
Existing member labels and name are never sent in an update, including on retries
or resubscription. If multiple requests are pending, the first confirmed creation
wins, not the first form submission.

Previously issued tokens containing `memberId` remain valid for their original
48-hour expiry. The member ID and current email must match the signed address
before any enrollment. These legacy confirmations never attach new attribution.
Members already present without signup labels remain **unknown/unattributed**;
resubscription is not evidence of their original source, so no backfill is inferred.

## Fields and privacy

The shared browser helper captures the first acquisition in each tab's
`sessionStorage` on the initial visit. This is not a cross-session cookie or
cross-device identifier. It preserves acquisition across internal navigation but
reads the conversion pathname at submission time. Attribution is best effort when
storage/referrer information is unavailable and is client-reported, not an
authenticated marketing claim.

| Field | Meaning |
| --- | --- |
| `placement` | `footer`, `newsletter-page`, or the shared comments flow's `comments` |
| `page` | Current public conversion pathname, without query or fragment |
| `source` | First valid `utm_source`, otherwise external referrer hostname or `direct`; invalid server values become `unknown` |
| `medium` | Optional first-visit `utm_medium` |
| `campaign` | Optional first-visit `utm_campaign` |
| `referrer` | Optional external hostname only, never its full URL |

Only bounded, allowlisted values become labels. Invalid placement/page yields no
attribution; old clients with no attribution remain supported without invented
placement. URLs, query strings, hashes, private/internal paths, emails, unexpected
keys and invalid dimensions are not copied into attribution labels. Use simple
non-sensitive campaign identifiers, not personal information.

## Ghost reporting

Filter Ghost members by label, or group exported member labels by these prefixes:

- `signup:footer`, `signup:newsletter-page`, `signup:comments`: first confirmed placement.
- `signup-page:/blog/example`: public page on which conversion happened.
- `signup-source:twitter` (or `direct`, `unknown`, a referral hostname, etc.): acquisition source.
- `signup-medium:social`: optional acquisition medium.
- `signup-campaign:launch`: optional campaign.
- `signup-referrer:t.co`: optional referral hostname.

Placement, conversion page and acquisition source are separate dimensions; do not
count them as interchangeable channels. Missing labels on legacy members mean
unknown, not direct traffic. These labels describe the original confirmed member
creation and are not overwritten by later commenting or newsletter resubscription.

## Operational safeguards and donation opt-in

`src/lib/newsletter/confirmation-core.mjs` owns HMAC signing, payload validation
and the 48-hour lifetime. `confirm-token.ts` adds the site's attribution allowlist.
`confirmation-sender.mjs` is the shared Resend transport for public signup and the
Node donation worker (`scripts/donations.mjs` via `src/lib/donations/jobs.mjs`).
The worker imports plain `.mjs` directly: no bundler, TS aliases or self-HTTP calls.

Both paths require `NEWSLETTER_CONFIRM_SECRET` of at least 32 characters,
`GHOST_URL`, `GHOST_ADMIN_API_KEY`, `RESEND_API_KEY`, and `RESEND_FROM_EMAIL`.
Missing/short signing configuration fails closed, including confirmation GETs.
A provider error, exception or response without an accepted message ID is not a
successful send. Provider acceptance is not evidence of inbox delivery.

Confirmation links use **`NEXT_PUBLIC_SITE_URL`**, not `DONATIONS_ORIGIN`.
Set it to the Next site's origin, including the test port when testing locally;
otherwise the default is `https://www.vinteum.org`. The shared sender retains the
Resend SDK's trusted `RESEND_BASE_URL` override for isolated SMTP/API capture.
Only HTTP(S) transport URLs without embedded credentials/query/fragment are
accepted. Never set the override to an untrusted destination: it receives the
provider Authorization header. Donation receipts still use their existing,
separate mail implementation and `DONATIONS_FROM_EMAIL` fallback; this patch
does not change receipt/payment transport or monetary state transitions.

The existing paid + explicit newsletter-consent gate enqueues one newsletter
outbox item. Delivery now requests ownership confirmation instead of creating or
updating Ghost. Only email, bounded name and the configured newsletter ID enter
its signed request; donor message, organization, payment and financial fields
never enter the token or Ghost. The public endpoint's IP quota is not applied
to this trusted queued path. Existing queue retry/parking/dedupe behavior remains;
missing signing/mail configuration parks the item as `Newsletter unavailable`.
Within a live provider idempotency key, outbox creation time keeps token/mail
bytes stable. Old parked requests renew issuance and its key on a UTC-day basis,
so delayed delivery does not send an expired link. A retry across that renewal
boundary can send another confirmation request, never enroll a member.

Existing Ghost newsletters/name/labels are preserved by the same confirmation
route. Checkout consent/payment alone cannot reactivate a globally unsubscribed
member; an explicit click on the signed ownership link is a new confirmed
subscription request, as it is for the public form.

Public signup bodies are stream-bounded to 16 KiB, even without Content-Length.
The per-process limiter stores SHA-256 keys, at most 5,000 active buckets, and
expires each bucket using its own window. At capacity, new keys fail closed
rather than evicting active daily-address counters. State resets on restart and
is not shared between processes: this is abuse damping, not a durable quota.
Never trust the first `X-Forwarded-For` value. Distinct IP buckets require both
`NEWSLETTER_TRUST_PROXY=true` and `NEWSLETTER_PROXY_IP_HEADER=x-real-ip`, a
proxy that overwrites that header, and blocked direct access to Node. Without
that deployment guarantee, or on an invalid IP, requests share a conservative
global bucket (5 per 15 minutes). Each address is capped at 3 mails per 24 hours.

The result page reads server `searchParams`: only exact `status=ok` displays
success. Invalid/expired/missing statuses offer fresh signup; a service failure
explains retrying the original email link. The existing language context selects
EN/PT, without trusting arbitrary query text as UI copy.

### Deferred tradeoffs

Links are signed, not encrypted or single-use. They remain replayable until
expiry, including after a later unsubscribe; scanners that open links may also
trigger enrollment. Concurrent confirmed requests still use Ghost's existing
lookup/create/retry and read/union/write behavior; this patch does not add a
transactional pending store, single-use redemption or serialize Ghost updates.
Address/name and allowlisted fields are visible to anyone possessing a link.

## Local verification

Install with Node 22 and `npx pnpm@10 install --frozen-lockfile --ignore-workspace`.
Run `npx pnpm@10 test`, `npx pnpm@10 exec tsc --noEmit`, and
`npx pnpm@10 build`. Tests replace the HTTP transport with in-memory fixtures;
no production Ghost/Resend credentials or services are required.
