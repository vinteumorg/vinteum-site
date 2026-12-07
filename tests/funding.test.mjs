import test from 'node:test';
import assert from 'node:assert/strict';
import { createFundingHandler } from '../src/lib/funding/handler.ts';

const scholarship = { kind: 'scholarship', name: 'Student', university: 'University', email: 'student@example.org', consent: true, locale: 'EN', company: '' };
const config = { apiKey: 'unit-test-only', from: 'site@example.org', to: 'team@example.org' };
const request = (body) => new Request('http://localhost/api/funding/submit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });

test('unit: rejects cross-origin browser submissions without a provider call (mock transport)', async () => {
    let calls = 0;
    const handler = createFundingHandler({ config: () => config, send: async () => { calls++; return { data: { id: 'unit-test-id' } }; } });
    const req = request(scholarship);
    req.headers.set('origin', 'https://other.example.org');
    assert.equal((await handler(req)).status, 403);
    assert.equal(calls, 0);
});

test('unit: scholarship mail requires explicit consent and provider acceptance (mock transport)', async () => {
    const sent = [];
    const handler = createFundingHandler({ config: () => config, send: async (mail) => { sent.push(mail); return { data: { id: 'unit-test-id' }, error: null }; } });
    assert.equal((await handler(request({ ...scholarship, consent: false }))).status, 400);
    assert.equal(sent.length, 0);
    const response = await handler(request(scholarship));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { success: true });
    assert.equal(sent[0].to, config.to);
    assert.equal(sent[0].replyTo, scholarship.email);
    assert.match(sent[0].subject, /Research scholarship interest/);
    assert.match(sent[0].text, /University: University/);
    assert.match(sent[0].text, /Contact consent: yes/);
});


const fellowship = { kind: 'fellowship', name: 'Applicant', email: 'applicant@example.org', background: 'Education', technicalExperience: 'Systems programming', motivation: 'Contribute to Bitcoin', locale: 'BR' };
function setup(result = { data: { id: 'unit-test-id' } }, overrides = {}) {
    const sent = [];
    const handler = createFundingHandler({ config: () => config, send: async mail => { sent.push(mail); if (result instanceof Error) throw result; return result; }, ...overrides });
    return { handler, sent };
}

test('unit: fellowship content and normalized optional links (mock transport)', async () => {
    const { handler, sent } = setup();
    assert.equal((await handler(request({ ...fellowship, name: '<img src=x>', linkedin: 'linkedin.com/in/person', github: 'https://github.com/person', otherLinks: 'example.org/project\nhttps://example.net/' }))).status, 200);
    assert.match(sent[0].subject, /Fellowship application/);
    for (const text of ['Education', 'Systems programming', 'Contribute to Bitcoin', 'https://linkedin.com/in/person', 'https://github.com/person', 'https://example.org/project', 'Form language: BR']) assert.ok(sent[0].text.includes(text), text);
    assert.ok(sent[0].html.includes('&lt;img src=x&gt;'));
    assert.ok(!sent[0].html.includes('<img'));
    assert.ok(!sent[0].text.includes('Contact consent'));
});

test('unit: fellowship accepts omitted optional links (mock transport)', async () => {
    const { handler, sent } = setup();
    assert.equal((await handler(request(fellowship))).status, 200);
    assert.match(sent[0].text, /GitHub: Not provided/);
});

for (const [label, body] of [
    ['null', null], ['array', []], ['unknown kind', { ...scholarship, kind: 'grants' }],
    ['missing consent', { ...scholarship, consent: undefined }], ['string consent', { ...scholarship, consent: 'true' }],
    ['missing university', { ...scholarship, university: '' }], ['invalid email', { ...scholarship, email: 'x@x' }],
    ['header newline', { ...scholarship, name: 'Person\r\nSubject: injected' }],
    ['long name', { ...scholarship, name: 'a'.repeat(121) }], ['non-string', { ...scholarship, university: {} }],
    ['honeypot', { ...scholarship, company: 'bot' }], ['invalid locale', { ...scholarship, locale: 'xx' }],
    ...['background', 'technicalExperience', 'motivation'].map(key => ['missing ' + key, { ...fellowship, [key]: '' }]),
    ...['http://example.org', 'javascript:alert(1)', 'https://127.0.0.1', 'https://[::1]', 'https://localhost', 'https://x.local', 'https://user:pass@example.org', 'https://example.org:8080'].map(github => ['unsafe link ' + github, { ...fellowship, github }]),
]) test('unit: rejects ' + label + ' before transport (mock transport)', async () => {
    const { handler, sent } = setup();
    assert.equal((await handler(request(body))).status, 400);
    assert.equal(sent.length, 0);
});

for (const result of [{ error: { message: 'Provider refusal' } }, { data: null }, { data: {} }, new Error('network')]) test('unit: no success without provider acceptance (mock transport)', async () => {
    const { handler } = setup(result);
    const response = await handler(request(scholarship));
    assert.equal(response.status, 502);
    assert.equal((await response.json()).success, undefined);
});

test('unit: configuration fails closed (mock transport)', async () => {
    const { handler, sent } = setup(undefined, { config: () => ({}) });
    assert.equal((await handler(request(scholarship))).status, 503);
    assert.equal(sent.length, 0);
});

test('unit: bounds malformed, unsupported and streamed oversized requests (mock transport)', async () => {
    const { handler, sent } = setup();
    for (const [body, type, status] of [['{', 'application/json', 400], ['{}', 'text/plain', 415], ['x'.repeat(24001), 'application/json', 413]]) {
        const req = new Request('http://localhost/api/funding/submit', { method: 'POST', headers: { 'content-type': type }, body });
        assert.equal((await handler(req)).status, status);
    }
    const req = request(scholarship); req.headers.set('content-length', '24001');
    assert.equal((await handler(req)).status, 413);
    assert.equal(sent.length, 0);
});

test('unit: address and IP throttles expire (mock transport)', async () => {
    let time = 0;
    const { handler, sent } = setup(undefined, { now: () => time });
    for (let i=0; i<3; i++) assert.equal((await handler(request(scholarship))).status, 200);
    assert.equal((await handler(request(scholarship))).status, 429);
    time = 900001;
    assert.equal((await handler(request(scholarship))).status, 200);
    const blocked = setup();
    for (let i=0; i<10; i++) assert.equal((await blocked.handler(request({}))).status, 400);
    const response = await blocked.handler(request({}));
    assert.equal(response.status, 429);
    assert.equal(response.headers.get('retry-after'), '900');
    assert.equal(sent.length, 4);
});
