import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
const url=new URL('../src/lib/newsletter/signup-attribution.ts',import.meta.url);
const implementation=existsSync(url)?await import(url.href):{};

test('attribution labels distinguish placement, conversion page and acquisition',()=>{
 assert.equal(typeof implementation.attributionLabels,'function');
 assert.deepEqual(implementation.attributionLabels({placement:'footer',page:'/blog/bitcoin-privacy',source:'linkedin',medium:'social',campaign:'deep-dive',referrer:'www.linkedin.com'}),['signup:footer','signup-page:/blog/bitcoin-privacy','signup-source:linkedin','signup-medium:social','signup-campaign:deep-dive','signup-referrer:www.linkedin.com']);
});

test('first visit acquisition survives internal navigation while conversion page stays current',()=>{
 assert.equal(typeof implementation.captureSignupVisit,'function');
 const storage=new Map();
 globalThis.window={location:{href:'https://www.vinteum.org/blog/intro?utm_source=linkedin&utm_medium=social&utm_campaign=deep-dive&token=secret'},sessionStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)}};
 globalThis.document={referrer:'https://www.linkedin.com/feed/?email=private@example.org'};
 try {
  implementation.captureSignupVisit();
  window.location.href='https://www.vinteum.org/about?utm_source=overwrite#secret';document.referrer='https://www.vinteum.org/blog/intro';
  implementation.captureSignupVisit();
  assert.deepEqual(implementation.readSignupAttribution('footer'),{placement:'footer',page:'/about',source:'linkedin',medium:'social',campaign:'deep-dive',referrer:'www.linkedin.com'});
  assert.ok(!JSON.stringify([...storage]).includes('private@example.org'));
  assert.ok(!JSON.stringify([...storage]).includes('secret'));
 } finally {delete globalThis.window;delete globalThis.document;}
});
