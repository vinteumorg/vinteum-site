import test from 'node:test';
import assert from 'node:assert/strict';
import { deliverOutbox } from '../src/lib/donations/jobs.mjs';
import { verifyConfirmation } from '../src/lib/newsletter/confirmation-core.mjs';

test('a delayed donor confirmation keeps a usable lifetime after provider acceptance near UTC midnight', async () => {
    const env = { ...process.env };
    const originalFetch = globalThis.fetch;
    const originalNow = Date.now;
    let now = Date.parse('2026-12-07T23:59:59Z');
    let mail;
    Object.assign(process.env, {
        GHOST_URL: 'https://ghost.test', GHOST_ADMIN_API_KEY: 'test:' + 'ab'.repeat(32),
        RESEND_API_KEY: 're_test_fake', RESEND_FROM_EMAIL: 'test@example.org',
        NEWSLETTER_CONFIRM_SECRET: 'a'.repeat(48), NEXT_PUBLIC_SITE_URL: 'https://site.test',
        DONATIONS_GHOST_NEWSLETTER_ID: '6a441fc292d52a06b5b2ac07',
    });
    delete process.env.RESEND_BASE_URL;
    Date.now = () => now;
    globalThis.fetch = async (input, options) => {
        assert.equal(new URL(input).hostname, 'api.resend.com');
        mail = JSON.parse(options.body);
        now += 3000; // A real provider may accept after the old token's expiry.
        return Response.json({ id: 'accepted-test' });
    };
    try {
        await deliverOutbox({
            kind: 'newsletter', dedupe_key: 'donor:midnight-boundary',
            created_at: '2026-12-06T00:00:01Z',
            payload: { email: 'person@example.com', name: 'Person' },
        });
        const link = mail.text.match(/https:\/\/site\.test\/api\/newsletter\/confirm\?token=\S+/)[0];
        const confirmation = verifyConfirmation(new URL(link).searchParams.get('token'));
        assert.ok(confirmation, 'an accepted confirmation must not already be expired');
        assert.ok(confirmation.expiresAt - now >= 86400000 - 3000,
            'a parked request must retain at least one usable day, not seconds');
    } finally {
        globalThis.fetch = originalFetch;
        Date.now = originalNow;
        for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
        Object.assign(process.env, env);
    }
});
