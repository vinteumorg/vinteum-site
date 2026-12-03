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

## Local verification

Install with Node 22 and `npx pnpm@10 install --frozen-lockfile --ignore-workspace`.
Run `npx pnpm@10 test`, `npx pnpm@10 exec tsc --noEmit`, and
`npx pnpm@10 build`. Tests replace the HTTP transport with in-memory fixtures;
no production Ghost/Resend credentials or services are required.
