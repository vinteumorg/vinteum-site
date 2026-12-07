# Funding intake

`/funding` is the funding-only port of the reviewed Research experience. It does not publish the other Research pages or link applicants to the open research call.

## Mail configuration

The dedicated `POST /api/funding/submit` endpoint uses:

- `RESEND_API_KEY`
- `RESEND_FROM_EMAIL`
- `FUNDING_TO_EMAIL` (optional recipient override), otherwise `RESEND_TO_EMAIL`

The existing contact endpoint is unchanged. No newsletter API is called, no applicant confirmation email is sent, and no submission data is persisted locally or logged. The team receives kind-specific text and escaped HTML mail; the applicant address is only `replyTo`, not an additional recipient. Success requires Resend to return an accepted message ID without an error; this establishes acceptance, not inbox delivery. Missing configuration returns 503, provider failures return 502, and form errors preserve entered answers.

Scholarship interest requires name, university, email, and an explicitly checked contact-interest checkbox. Fellowship applications require name, email, background, technical experience, and motivation; LinkedIn, GitHub, and other HTTPS links are optional. Both languages use the same schema. Link domains without a scheme are normalized to HTTPS. The endpoint does not fetch submitted links.

## Abuse controls and operational boundaries

- JSON only, 24,000-byte body limit enforced while reading (not just through Content-Length).
- Strict field types and length limits, required fields and consent, fixed mail subjects, single-line header fields, HTML escaping.
- Off-screen company honeypot rejects submissions without sending or returning a false success.
- Browser Origin is checked against the request Host when present.
- Per-process limits: 10 requests per IP / 15 minutes; 3 valid submissions per address / 15 minutes. Keys are SHA-256 digests, expired entries are removed, and the map is bounded to 10,000 entries. Failed send attempts count toward the limit.

The deployment's trusted reverse proxy **must overwrite `X-Real-IP`**, not pass through a client-supplied value. Without that header callers share a conservative `unknown` bucket. These in-memory limits reset on process restart and are not shared across instances; use a shared proxy limiter if running multiple workers. This branch does not modify proxy or runtime configuration.

## Verification

```sh
node --experimental-strip-types --disable-warning=MODULE_TYPELESS_PACKAGE_JSON --test tests/funding.test.mjs
npx eslint src/app/components/research src/lib/funding src/lib/research-metadata.ts src/app/funding src/app/api/funding tests/funding.test.mjs
npx next build
```

Provider acceptance and refusal in the unit suite use an explicitly mocked transport. No credentials or real emails are required. The real production-build HTTP/browser smoke was run with all four mail configuration variables explicitly empty; a valid form must then return 503 and retain answers. Real Resend acceptance/delivery remains an operator check after authorization and configuration, not something established by these tests.
