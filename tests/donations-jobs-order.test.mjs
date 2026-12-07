import test from "node:test";
import assert from "node:assert/strict";

// The scheduler runs inside a request with a deadline. Receipts must not wait
// behind processor repair, and repair must not overrun the request.
test("runJobs delivers e-mail before reconciling and returns both phases", async () => {
  const { runJobs } = await import("../src/lib/donations/jobs.mjs");
  const order = [];
  const result = await runJobs({
    drain: async () => {
      order.push("outbox");
      return { sent: 2, failed: 0 };
    },
    reconcile: async () => {
      order.push("reconcile");
      return { checked: 3, failed: 0 };
    },
    prune: async () => order.push("prune"),
  });
  assert.deepEqual(order, ["outbox", "reconcile", "prune"]);
  assert.deepEqual(result.emails, { sent: 2, failed: 0 });
  assert.deepEqual(result.reconciliation, { checked: 3, failed: 0 });
});

test("reconcile stops starting new rows once its budget is spent", async () => {
  const { reconcile } = await import("../src/lib/donations/jobs.mjs");
  // An already-exhausted budget must not call the processor at all.
  const result = await reconcile({ budgetMs: -1 });
  assert.equal(result.checked, 0);
  assert.equal(result.failed, 0);
});
