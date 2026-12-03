# Native Ghost comments (opt-in)

The Next article embeds a real Ghost-rendered discussion page only after the reader clicks **Show comments**. Ghost owns member sessions, email confirmation, comments and moderation. The companion theme is in `deploy/ghost-comments-theme`.

## Signup and newsletter policy

Creating a free account also subscribes the reader to the publication's default signup newsletters. This is disclosed beside the article CTA and again before the signup form is submitted. The browser resolves every page of the public newsletters API and sends an explicit selection of newsletters marked `subscribe_on_signup: true`. If that configuration cannot be established, new registrations fail closed; existing members can still sign in.

Email ownership is confirmed by Ghost's native magic link before membership and enrollment are established. Signing in does not request newsletter enrollment. The authenticated discussion provides **Stop newsletter emails**, which removes newsletter subscriptions, reads the member back to verify the result, and keeps the account and comment access. It does not delete comments or change comment-reply notification preferences. Ghost's own newsletter unsubscribe links remain available.

Do not change the signup defaults to `false` to use this implementation. At least one active newsletter must be marked for signup. Do not send an empty array as a way to suppress signup enrollment: Ghost 6.57 treats it as "use defaults".

## Deployment prerequisites (not applied by this PR)

1. Keep `GHOST_COMMENTS_ENABLED` unset until the steps below have been checked in staging. Merging this PR alone does not enable comments.
2. Use the existing Ghost publication and database, not a second Ghost installation with unrelated post IDs. Enable native comments for free members and ensure membership signup and email delivery are configured.
3. ZIP the **contents** of `deploy/ghost-comments-theme` and upload/activate it in Ghost. This changes Ghost's frontend theme, so review the existing frontend and proxy configuration first. Set the theme's `frontend_origin` to the exact Next origin, e.g. `https://www.vinteum.org` (no path or trailing slash).
4. Serve the Ghost frontend on an HTTPS sibling subdomain of the site. An unrelated `*.ghost.io` iframe is cross-site and is not an equivalent cookie test. Allow framing only by the Next origin with `Content-Security-Policy: frame-ancestors https://www.vinteum.org`; remove any conflicting `X-Frame-Options: SAMEORIGIN` for discussion pages. Keep Ghost Admin protected and do not broadly relax its framing policy.
5. The proxy must serve `/<post-slug>/?vinteum_comments=1` from Ghost, along with `/assets/*`, `/public/*`, `/members/*` (including the `/members/?token=...` callback), `/ghost/api/content/*`, and the existing protected Ghost Admin routes. Preserve request bodies, query strings, cookies and separate `Set-Cookie` headers. Do not cache member/session responses. Keep authentication tokens out of proxy logs and analytics. Preserve unrelated blog redirects rather than replacing the entire proxy with an unrestricted pass-through.
6. Ghost's configured site URL must be the same origin as its discussion frontend, so emailed callback links establish the right host-only session cookie. The callback must reach Ghost, not a Next page or a redirect to `/blog/members/...`. A redirect followed by a 404 is not a working membership endpoint.
7. On the Next build, set:
   ```dotenv
   GHOST_COMMENTS_ENABLED=true
   GHOST_COMMENTS_ORIGIN=https://blog.vinteum.org
   ```
   These are server-controlled rollout settings, not public account credentials. Rebuild/redeploy Next to update prerendered articles. HTTPS is required except for loopback development. An explicit comments origin is recommended; the existing `GHOST_URL` is only a fallback.
8. Confirm signup → actual mailbox delivery → email confirmation → returning to the article → commenting → newsletter opt-out → commenting again → sign-out in real browsers on the staging origins. Confirm that existing unsubscribed members are not enrolled when signing in. Check mobile layout, moderation and failure/retry behavior before enabling production.

Email confirmation opens the native Ghost page in the email's browsing context. Return to the article and use **I have confirmed my email · reload discussion**, or reopen the discussion. There is also an external-tab fallback when framing or browser cookie policy prevents embedding.

## Validation

```sh
node --experimental-strip-types --test tests/comments.test.mjs
npx eslint src/app/components/blog/BlogComments.tsx src/lib/ghost/comments.ts 'src/app/blog/[slug]/page.tsx' deploy/ghost-comments-theme/assets/*.js
npx next build
```

Node 22.23 supports the type-stripping test command. No extra production dependencies or Admin API credentials are required by the component or the theme.

Local verification uses a separate Ghost 6.57.0 instance, SQLite fixture, loopback Next instance, browser and SMTP capture. Test accounts, cookies and mail tokens must stay outside the repository. Loopback verification does not establish that production proxy routes, HTTPS sibling-origin cookies, real mail delivery or moderation operations are configured correctly; those remain activation prerequisites. This is a custom native-frontend bridge, not a claim that Ghost officially supports headless Portal.

## Rollback

Unset `GHOST_COMMENTS_ENABLED` (or set it to `false`) and rebuild Next. No comment or member data is deleted. If reverting the Ghost theme/proxy, preserve working membership and unsubscribe routes for already-sent emails; do not make callback URLs redirect into Next's blog routes again.
