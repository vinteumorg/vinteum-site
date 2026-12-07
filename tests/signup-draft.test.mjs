import test from 'node:test';
import assert from 'node:assert/strict';

import * as draftModule from '../src/lib/newsletter/signup-draft.ts';
const memoryStorage = () => {
    const values = new Map();
    return {
        getItem: key => values.get(key) ?? null,
        setItem: (key, value) => values.set(key, value),
        removeItem: key => values.delete(key),
        values,
    };
};

test('article handoff preserves supported fields once, without storing other fields', () => {
    assert.equal(typeof draftModule.createSignupDraftHandoff, 'function', 'signup draft handoff is missing');
    const storage = memoryStorage();
    const handoff = draftModule.createSignupDraftHandoff(() => storage);
    assert.equal(handoff.save({ email: 'person@example.com', name: 'Person', attribution: 'private', company: '' }), true);
    assert.deepEqual(Object.keys(JSON.parse([...storage.values.values()][0])).sort(), ['company', 'email', 'expiresAt', 'name']);
    assert.deepEqual(handoff.take(), { email: 'person@example.com', name: 'Person', company: '' });
    assert.equal(handoff.take(), null);
    assert.equal(storage.values.size, 0);
});

test('draft accepts optional name and boundary lengths, rejecting oversized PII without truncation', () => {
    const storage = memoryStorage();
    const handoff = draftModule.createSignupDraftHandoff(() => storage);
    for (const [name, email, expected] of [
        ['', 'person@example.com', true],
        ['n'.repeat(120), 'e'.repeat(254), true],
        ['\u0001'.repeat(120), '\u0001'.repeat(254), true],
        ['n'.repeat(121), 'person@example.com', false],
        ['', 'e'.repeat(255), false],
    ]) {
        assert.equal(handoff.save({ name, email, company: '' }), expected);
        assert.deepEqual(handoff.take(), expected ? { name, email, company: '' } : null);
    }
});

test('absent/direct entry, copied tabs, malformed or tampered storage never prefill', () => {
    const storage = memoryStorage();
    const handoff = draftModule.createSignupDraftHandoff(() => storage, () => 1000);
    assert.equal(handoff.take(), null);
    handoff.save({ name: '', email: 'person@example.com', company: '' });
    const copied = memoryStorage();
    for (const [key, value] of storage.values) copied.setItem(key, value);
    assert.equal(draftModule.createSignupDraftHandoff(() => copied).take(), null);
    for (const invalid of ['{', 'null', '[]', '{}',
        JSON.stringify({ name: 7, email: 'person@example.com', company: '', expiresAt: 2000 }),
        JSON.stringify({ name: '', email: 'x'.repeat(255), company: '', expiresAt: 2000 }),
        JSON.stringify({ name: '', email: 'person@example.com', company: '', expiresAt: 9999999 }),
    ]) {
        handoff.save({ name: '', email: 'person@example.com', company: '' });
        const key = [...storage.values.keys()][0];
        storage.setItem(key, invalid);
        assert.equal(handoff.take(), null, invalid);
        assert.equal(storage.values.size, 0);
    }
});

test('filled trap or unavailable storage cannot create or resurrect a legitimate draft', () => {
    const storage = memoryStorage();
    let failing = false;
    const handoff = draftModule.createSignupDraftHandoff(() => { if (failing) throw new Error('blocked'); return storage; });
    handoff.save({ name: '', email: 'person@example.com', company: '' });
    assert.equal(handoff.save({ name: '', email: 'bot@example.com', company: 'trap' }), false);
    assert.equal(handoff.take(), null);
    handoff.save({ name: '', email: 'person@example.com', company: '' });
    failing = true;
    assert.equal(handoff.take(), null);
    assert.equal(handoff.save({ name: '', email: 'person@example.com', company: '' }), false);
    failing = false;
    assert.equal(handoff.take(), null);
    assert.equal(storage.values.size, 0);
});

test('newsletter snapshot is empty for SSR/direct entry, consumes once and survives StrictMode resubscription', () => {
    assert.equal(typeof draftModule.createSignupDraftStore, 'function', 'hydration-safe store is missing');
    const storage = memoryStorage();
    const handoff = draftModule.createSignupDraftHandoff(() => storage);
    handoff.save({ name: '', email: 'person@example.com', company: '' });
    const store = draftModule.createSignupDraftStore(handoff);
    assert.equal(store.getServerSnapshot(), null);
    assert.equal(store.getSnapshot(), null);
    let notifications = 0;
    const unsubscribe = store.subscribe(() => ++notifications);
    assert.deepEqual(store.getSnapshot(), { name: '', email: 'person@example.com', company: '' });
    assert.equal(notifications, 1);
    assert.equal(storage.values.size, 0);
    unsubscribe();
    store.subscribe(() => ++notifications)();
    assert.equal(notifications, 1, 'StrictMode resubscription must not re-read');
    const directEntry = draftModule.createSignupDraftStore(handoff);
    directEntry.subscribe(() => assert.fail('direct entry has no draft'))();
    assert.equal(directEntry.getSnapshot(), null);
});

test('Ghost submit carries only supported fields to a fixed URL, never enrolls or redirects a filled trap', () => {
    assert.equal(typeof draftModule.handoffGhostSignup, 'function', 'Ghost form handoff is missing');
    const storage = memoryStorage();
    const handoff = draftModule.createSignupDraftHandoff(() => storage);
    const routes = [];
    const navigate = route => routes.push(route);
    // DOM-shaped controls; a real browser fixture exercises selector matching separately.
    const form = (email, name, company = '') => ({
        querySelector: selector => selector.includes('data-members-email') ? { value: email }
            : selector.includes('data-members-name') ? (name === undefined ? null : { value: name }) : null,
        querySelectorAll: () => [{ value: company }],
    });
    assert.equal(draftModule.handoffGhostSignup(form('person@example.com', 'Person'), navigate, handoff), true);
    assert.deepEqual(routes, ['/newsletter']);
    assert.deepEqual(handoff.take(), { name: 'Person', email: 'person@example.com', company: '' });
    draftModule.handoffGhostSignup(form('person@example.com'), navigate, handoff);
    assert.deepEqual(handoff.take(), { name: '', email: 'person@example.com', company: '' });
    assert.equal(draftModule.handoffGhostSignup(form('bot@example.com', 'Bot', 'trap'), navigate, handoff), false);
    assert.equal(routes.length, 2);
    assert.equal(handoff.take(), null);
    const blocked = draftModule.createSignupDraftHandoff(() => { throw new Error('blocked'); });
    assert.equal(draftModule.handoffGhostSignup(form('person@example.com', 'Person'), navigate, blocked), false);
    assert.equal(routes.length, 2, 'blocked storage must leave the entered card in place');
});

test('draft expires after two minutes and is physically removed by its timeout', () => {
    const storage = memoryStorage();
    let now = 1000;
    let expire;
    const handoff = draftModule.createSignupDraftHandoff(() => storage, () => now, callback => { expire = callback; });
    handoff.save({ email: 'person@example.com', name: '', company: '' });
    now += 120_000;
    assert.equal(handoff.take(), null);
    handoff.save({ email: 'person@example.com', name: '', company: '' });
    assert.equal(typeof expire, 'function');
    expire();
    assert.equal(storage.values.size, 0);
    assert.equal(handoff.take(), null);
});
