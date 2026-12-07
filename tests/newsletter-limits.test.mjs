import test from 'node:test';
import assert from 'node:assert/strict';
import { allowHit, resetRateLimit } from '../src/lib/rate-limit.ts';

test('short window cleanup never resets an active daily address cap', () => {
 const real = Date.now; let now = 100000; Date.now = () => now;
 try {
  resetRateLimit(); assert.equal(allowHit('daily', 1, 86400000), true);
  now += 1000000;
  for(let i=0;i<5000;i++) allowHit(`ip:${i}`, 1, 900000);
  assert.equal(allowHit('daily', 1, 86400000), false);
 } finally { Date.now=real; resetRateLimit(); }
});
test('capacity fails closed without evicting active counters', () => {
 resetRateLimit();
 for(let i=0;i<5000;i++) assert.equal(allowHit(`active:${i}`, 1, 86400000),true);
 assert.equal(allowHit('overflow',1,86400000),false);
 assert.equal(allowHit('active:0',1,86400000),false);
 resetRateLimit();
});
