import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { NextRequest } from 'next/server';
import { POST } from '../src/app/api/newsletter/subscribe/route.ts';
import { GET } from '../src/app/api/newsletter/confirm/route.ts';
import { verifyConfirmation, signConfirmation } from '../src/lib/newsletter/confirm-token.ts';
import { resetRateLimit } from '../src/lib/rate-limit.ts';

const memberId = '6b09630305e6ab38afd11c3b';
const newsletter = '6a441fc292d52a06b5b2ac07';
const otherNewsletter = '6a441fc292d52a06b5b2ac08';
const attribution = { placement: 'footer', page: '/blog/bitcoin', source: 'twitter', medium: 'social', campaign: 'launch', referrer: 't.co' };
const originalFetch = globalThis.fetch;
let calls, members, mail;
const json = (body, status = 200) => Response.json(body, { status });

beforeEach(() => {
    resetRateLimit();
    delete process.env.NEWSLETTER_TRUST_PROXY;
    delete process.env.NEWSLETTER_PROXY_IP_HEADER;
    delete process.env.RESEND_BASE_URL;
    calls = []; members = []; mail = null;
    Object.assign(process.env, {
        GHOST_URL: 'https://ghost.test', GHOST_ADMIN_API_KEY: `${memberId}:${'ab'.repeat(32)}`,
        RESEND_API_KEY: 're_test_fake', RESEND_FROM_EMAIL: 'test@example.com',
        NEWSLETTER_CONFIRM_SECRET: 'a'.repeat(48), NEXT_PUBLIC_SITE_URL: 'https://site.test',
    });
    globalThis.fetch = async (input, init = {}) => {
        const url = new URL(input);
        const method = init.method || 'GET';
        const body = init.body ? JSON.parse(init.body) : undefined;
        calls.push({ url, method, body });
        if (url.hostname === 'api.resend.com') { mail = body; return json({ id: 'mail-test' }); }
        assert.equal(url.hostname, 'ghost.test', 'test must never access real services');
        if (method === 'POST') {
            if (members.length) return json({}, 422);
            members.push({ id: memberId, ...body.members[0] });
            return json({ members });
        }
        if (method === 'PUT') {
            Object.assign(members[0], body.members[0]);
            return json({ members });
        }
        return json({ members });
    };
});
afterEach(() => { globalThis.fetch = originalFetch; });

async function signup(extra = {}) {
    return POST(new NextRequest('https://site.test/api/newsletter/subscribe', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'person@example.com', name: 'Person', newsletters: [newsletter], attribution, ...extra }),
    }));
}
function mailedToken() {
    return new URL(mail.text.match(/https:\/\/site\.test\/api\/newsletter\/confirm\?token=\S+/)[0]).searchParams.get('token');
}
async function confirm(token = mailedToken()) {
    return GET(new NextRequest(`https://site.test/api/newsletter/confirm?token=${encodeURIComponent(token)}`));
}

test('missing or short signing secrets fail closed on signup and confirmation', async () => {
    const token = signConfirmation({ email: 'person@example.com', newsletters: [newsletter] });
    for (const secret of ['', 'short']) {
        process.env.NEWSLETTER_CONFIRM_SECRET = secret;
        assert.equal((await signup()).status, 503);
        assert.match((await confirm(token)).headers.get('location'), /status=error$/);
    }
    assert.deepEqual(calls, []);
});
test('oversized bodies are rejected even without Content-Length', async () => {
    const response = await signup({ ignored: 'x'.repeat(20000) });
    assert.equal(response.status, 413);
    assert.deepEqual(calls, []);
});
test('provider refusal, missing accepted id and network failure never report success', async () => {
    for(const result of [Response.json({error:'refused'}, {status:422}), Response.json({}), null]) {
        resetRateLimit();
        globalThis.fetch = async () => { if (!result) throw Error('offline'); return result; };
        assert.equal((await signup()).status, 503);
    }
});
test('untrusted first XFF and x-real-ip cannot rotate the conservative global bucket', async () => {
    for(let i=0;i<6;i++) {
        const r = await POST(new NextRequest('https://site.test/api/newsletter/subscribe', {
            method:'POST', headers: {'x-forwarded-for': `198.51.100.${i}`, 'x-real-ip': `198.51.100.${i}`},
            body: JSON.stringify({email:`p${i}@example.com`, newsletters:[newsletter]})
        }));
        assert.equal(r.status, i<5 ? 200 : 429);
    }
});
test('only explicitly trusted valid x-real-ip gets a separate bucket', async () => {
    process.env.NEWSLETTER_TRUST_PROXY='true'; process.env.NEWSLETTER_PROXY_IP_HEADER='x-real-ip';
    for(let i=0;i<6;i++) {
        const r= await POST(new NextRequest('https://site.test/api/newsletter/subscribe', {method:'POST', headers:{'x-real-ip':`198.51.100.${i}`}, body:JSON.stringify({email:`p${i}@example.com`,newsletters:[newsletter]})}));
        assert.equal(r.status,200);
    }
    resetRateLimit();
    for(let i=0;i<6;i++) {
        const r= await POST(new NextRequest('https://site.test/api/newsletter/subscribe', {method:'POST', headers:{'x-real-ip':`not-an-ip-${i}`}, body:JSON.stringify({email:`z${i}@example.com`,newsletters:[newsletter]})}));
        assert.equal(r.status,i<5?200:429);
    }
});
test('donation outbox uses the same ownership gate and creates Ghost membership only at confirmation', async () => {
    const { deliverOutbox } = await import('../src/lib/donations/jobs.mjs');
    process.env.DONATIONS_GHOST_NEWSLETTER_ID = newsletter;
    await deliverOutbox({ kind: 'newsletter', dedupe_key: 'donor:proof', created_at: new Date(), payload: {
        email: 'person@example.com', name: 'Donor', organization:'never-copy', message:'never-copy', amount:1000,
    } });
    assert.deepEqual(members, []);
    assert.equal(calls.filter(c => c.url.hostname === 'ghost.test').length,0);
    assert.equal(verifyConfirmation(mailedToken()).name,'Donor');
    assert.equal(verifyConfirmation(mailedToken()).attribution,null);
    assert.match((await confirm()).headers.get('location'),/status=ok$/);
    assert.equal(members[0].name,'Donor');
    assert.deepEqual(members[0].labels,[]);
    assert.deepEqual(members[0].newsletters,[{id:newsletter}]);
    assert.equal(members[0].subscribed,true);
});
test('donor optional and long names remain confirmable without leaking other donor fields', async () => {
    const { deliverOutbox } = await import('../src/lib/donations/jobs.mjs');
    process.env.DONATIONS_GHOST_NEWSLETTER_ID = newsletter;
    for (const name of [undefined, null, '', 'A'.repeat(200), 'First\nLast']) {
        await deliverOutbox({kind:'newsletter',dedupe_key:'donor:name',created_at:new Date(),payload:{email:'person@example.com',name}});
        const signed=verifyConfirmation(mailedToken());
        assert.ok(signed, `confirmable name: ${JSON.stringify(name)}`);
        assert.equal(signed.name, typeof name === 'string' ? name.replace(/[\r\n]+/g,' ').trim().slice(0,120) : '');
    }
});
test('donor confirmation unions existing choices only after explicit ownership proof', async () => {
    const { deliverOutbox } = await import('../src/lib/donations/jobs.mjs');
    process.env.DONATIONS_GHOST_NEWSLETTER_ID = newsletter;
    members = [{id:memberId,email:'person@example.com',name:'Original',subscribed:false,labels:[{name:'original'}],newsletters:[{id:otherNewsletter}]}];
    await deliverOutbox({kind:'newsletter',dedupe_key:'donor:existing',created_at:new Date(),payload:{email:'person@example.com',name:'Donor'}});
    assert.equal(members[0].subscribed,false,'checkout consent and payment do not override global unsubscribe');
    assert.equal(calls.filter(c=>c.url.hostname==='ghost.test').length,0);
    assert.match((await confirm()).headers.get('location'),/status=ok$/);
    assert.equal(members[0].name,'Original');
    assert.deepEqual(members[0].labels,[{name:'original'}]);
    assert.deepEqual(members[0].newsletters,[{id:otherNewsletter},{id:newsletter}]);
});
test('Resend sandbox override is honored and unsafe transport URLs fail closed', async () => {
    process.env.RESEND_BASE_URL='http://sandbox.test:3001';
    globalThis.fetch=async (url, init)=>{
        assert.equal(new URL(url).origin,'http://sandbox.test:3001');
        assert.ok(init.signal instanceof AbortSignal, 'shared transport retains a bounded request timeout');
        mail=JSON.parse(init.body); return Response.json({id:'sandbox-accepted'});
    };
    assert.equal((await signup()).status,200);
    assert.ok(mail);
    for (const url of ['file:///private', 'http://user:password@sandbox.test']) {
        resetRateLimit(); process.env.RESEND_BASE_URL=url;
        assert.equal((await signup()).status,503);
    }
});
test('signup mails a signed request but creates no Ghost member or labels before ownership confirmation', async () => {
    assert.equal((await signup()).status, 200);
    assert.ok(mail);
    assert.equal(calls.filter(c => c.url.hostname === 'ghost.test').length, 0);
    assert.deepEqual(members, []);
    const data = verifyConfirmation(mailedToken());
    assert.equal(data.memberId, undefined);
    assert.equal(data.name, 'Person');
    assert.deepEqual(data.attribution, attribution);
});

test('confirmation creates a new member with the signed first-origin labels then enrolls the requested newsletter', async () => {
    await signup();
    const response = await confirm();
    assert.match(response.headers.get('location'), /status=ok$/);
    const create = calls.find(c => c.url.hostname === 'ghost.test' && c.method === 'POST').body.members[0];
    assert.deepEqual(create.newsletters, []);
    assert.equal(create.subscribed, false);
    assert.deepEqual(create.labels, [
        'signup:footer', 'signup-page:/blog/bitcoin', 'signup-source:twitter',
        'signup-medium:social', 'signup-campaign:launch', 'signup-referrer:t.co',
    ].map(name => ({ name })));
    assert.deepEqual(members[0].newsletters, [{ id: newsletter }]);
    assert.equal(members[0].subscribed, true);
});

test('existing members keep their first confirmed source, unrelated labels, profile and newsletters', async () => {
    const labels = [{ name: 'signup:comments' }, { name: 'signup-source:nostr' }, { name: 'donor' }];
    members = [{ id: memberId, email: 'person@example.com', name: 'Original', labels, newsletters: [{ id: otherNewsletter }] }];
    await signup();
    assert.match((await confirm()).headers.get('location'), /status=ok$/);
    assert.deepEqual(members[0].labels, labels);
    assert.equal(members[0].name, 'Original');
    assert.deepEqual(members[0].newsletters, [{ id: otherNewsletter }, { id: newsletter }]);
    assert.equal(calls.filter(c => c.url.hostname === 'ghost.test' && c.method === 'POST').length, 0);
});

test('legacy memberId confirmation rejects a member whose current email differs from the signed email', async () => {
    members = [{ id: memberId, email: 'other@example.com', newsletters: [] }];
    const token = signConfirmation({ memberId, email: 'person@example.com', newsletters: [newsletter] });
    assert.match((await confirm(token)).headers.get('location'), /status=error$/);
    assert.equal(calls.filter(c => c.method === 'PUT' || c.method === 'POST').length, 0);
});

test('malformed JSON shapes are rejected without sending mail or touching Ghost', async () => {
    for (const body of ['null', '[]', '"text"', '{']) {
        const response = await POST(new NextRequest('https://site.test/api/newsletter/subscribe', { method: 'POST', body }));
        assert.equal(response.status, 400);
    }
    assert.deepEqual(calls, []);
});

test('confirmation service failure redirects to error rather than throwing', async () => {
    await signup();
    const token = mailedToken();
    globalThis.fetch = async () => { throw new Error('test network failure'); };
    assert.match((await confirm(token)).headers.get('location'), /status=error$/);
});

test('first confirmed request wins even when another placement was submitted earlier', async () => {
    await signup();
    const earlierFooter = mailedToken();
    await signup({ attribution: { placement: 'newsletter-page', page: '/newsletter', source: 'nostr' } });
    const confirmedFirst = mailedToken();
    assert.match((await confirm(confirmedFirst)).headers.get('location'), /status=ok$/);
    assert.match((await confirm(earlierFooter)).headers.get('location'), /status=ok$/);
    assert.match((await confirm(confirmedFirst)).headers.get('location'), /status=ok$/);
    assert.deepEqual(members[0].labels, ['signup:newsletter-page', 'signup-page:/newsletter', 'signup-source:nostr'].map(name => ({ name })));
    assert.equal(calls.filter(c => c.method === 'POST' && c.url.hostname === 'ghost.test').length, 1);
});

test('legacy token format remains valid without relabeling unattributed members', async () => {
    members = [{ id: memberId, email: 'person@example.com', labels: [{ name: 'donor' }], newsletters: [{ id: otherNewsletter }] }];
    const payload = Buffer.from(JSON.stringify({ memberId, email: 'person@example.com', newsletters: [newsletter], expiresAt: Date.now() + 10000 })).toString('base64url');
    const signature = crypto.createHmac('sha256', process.env.NEWSLETTER_CONFIRM_SECRET).update(payload).digest('base64url');
    assert.match((await confirm(`${payload}.${signature}`)).headers.get('location'), /status=ok$/);
    assert.deepEqual(members[0].labels, [{ name: 'donor' }]);
    assert.deepEqual(members[0].newsletters, [{ id: otherNewsletter }, { id: newsletter }]);
    assert.equal(calls.filter(c => c.method === 'POST').length, 0);
});

test('invalid tokens cannot create members, attach labels or enroll newsletters', async () => {
    assert.match((await confirm('invalid')).headers.get('location'), /status=invalid$/);
    assert.deepEqual(calls, []);
});

test('old clients and malformed attribution confirm without invented origin labels', async () => {
    for (const value of [undefined, null, { placement: 'unknown', page: '/newsletter' }, { ...attribution, page: '/newsletter?email=private#token' }]) {
        members = [];
        resetRateLimit();
        await signup({ attribution: value });
        assert.equal(verifyConfirmation(mailedToken()).attribution, null);
        assert.match((await confirm()).headers.get('location'), /status=ok$/);
        assert.deepEqual(members[0].labels, []);
    }
});
