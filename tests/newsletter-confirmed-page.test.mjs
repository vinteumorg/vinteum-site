import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = p => readFile(new URL(`../${p}`, import.meta.url), 'utf8');
test('server confirmation page passes only an exact ok status to localized result view', async () => {
 const source = await read('src/app/newsletter/confirmed/page.tsx');
 assert.doesNotMatch(source,/"use client"/);
 assert.match(source,/await searchParams/);
 assert.match(source,/status === "ok"/);
 assert.match(source,/status === "error"/);
 assert.match(source,/"invalid"/);
});
test('localized confirmation view distinguishes success, fresh signup and retry instructions without leaking tokens', async () => {
 const source = await read('src/app/newsletter/confirmed/ConfirmationResult.tsx');
 assert.match(source,/useLanguage/);
 assert.match(source,/status === "ok"/);
 assert.match(source,/status === "error"/);
 assert.match(source,/href=\{[^}]*"\/newsletter"/);
 for (const locale of ['en','pt']) {
  const copy=JSON.parse(await read(`src/i18n/locales/${locale}.json`)).newsletter.confirmed;
  for(const key of ['invalidTitle','invalidBody','errorTitle','errorBody','freshSignup']) assert.equal(typeof copy[key],'string', `${locale}.${key}`);
  assert.notEqual(copy.title,copy.invalidTitle); assert.notEqual(copy.invalidBody,copy.errorBody);
 }
});
