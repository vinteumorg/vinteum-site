import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { ensureMember, subscribeMember } from '../src/lib/ghost/members.ts';

const originalFetch = globalThis.fetch;
const id = '6b09630305e6ab38afd11c3b';
const newsletter = '6a441fc292d52a06b5b2ac07';
const otherNewsletter = '6a441fc292d52a06b5b2ac08';
process.env.GHOST_URL = 'https://ghost.test';
process.env.GHOST_ADMIN_API_KEY = `${id}:${'ab'.repeat(32)}`;
afterEach(() => { globalThis.fetch = originalFetch; });

test('new confirmed members explicitly opt out of Ghost default newsletter enrollment', async () => {
    const writes = [];
    globalThis.fetch = async (_url, init = {}) => {
        if (init.method === 'POST') {
            const member = JSON.parse(init.body).members[0];
            writes.push(member);
            return Response.json({ members: [{ id, ...member }] });
        }
        return Response.json({ members: [] });
    };
    assert.deepEqual(await ensureMember('person@example.com', 'Person'), { id, email: 'person@example.com' });
    assert.equal(writes.length, 1);
    assert.deepEqual(writes[0].newsletters, []);
    assert.equal(writes[0].subscribed, false);
});

test('resubscription unions requested newsletters without replacing current subscriptions or labels', async () => {
    const calls = [];
    globalThis.fetch = async (_url, init = {}) => {
        calls.push(init);
        return Response.json({ members: [{ id, email: 'person@example.com', newsletters: [{ id: otherNewsletter }], labels: [{ name: 'signup:comments' }, { name: 'donor' }] }] });
    };
    assert.equal(await subscribeMember(id, [newsletter, newsletter]), true);
    const update = JSON.parse(calls.find(c => c.method === 'PUT').body).members[0];
    assert.deepEqual(update.newsletters, [{ id: otherNewsletter }, { id: newsletter }]);
    assert.equal(update.subscribed, true);
    assert.equal(update.labels, undefined);
});

test('a concurrent member creation conflict looks up the winner without relabeling it', async () => {
    const calls = [];
    globalThis.fetch = async (url, init = {}) => {
        calls.push({ url, ...init });
        if (calls.length === 1) return Response.json({ members: [] });
        if (init.method === 'POST') return Response.json({}, { status: 422 });
        return Response.json({ members: [{ id, email: 'person@example.com', labels: [{ name: 'signup:comments' }] }] });
    };
    assert.deepEqual(await ensureMember('person@example.com', 'Person', { placement: 'footer', page: '/', source: 'direct' }), { id, email: 'person@example.com' });
    assert.deepEqual(calls.map(c => c.method || 'GET'), ['GET', 'POST', 'GET']);
});

test('failed member reads never attempt creation or subscription replacement', async () => {
    const methods = [];
    globalThis.fetch = async (_url, init = {}) => {
        methods.push(init.method || 'GET');
        return Response.json({}, { status: 503 });
    };
    assert.equal(await ensureMember('person@example.com', 'Person'), null);
    assert.equal(await subscribeMember(id, [newsletter], 'person@example.com'), false);
    assert.deepEqual(methods, ['GET', 'GET']);
});

test('member lookup uses Ghost NQL single-quoted literals and escapes apostrophes', async () => {
    const email = "o'reilly@comments-test.invalid";
    globalThis.fetch = async (url) => {
        assert.equal(new URL(url).searchParams.get('filter'), "email:'o\\'reilly@comments-test.invalid'");
        return Response.json({ members: [{ id, email }] });
    };
    assert.deepEqual(await ensureMember(email, ''), { id, email });
});
