import { createHash } from "node:crypto";

// Per-process abuse damping, not a durable/shared quota. Each counter carries
// its own expiry: a short IP window must not clear a daily address counter.
type Bucket = { hits: number[]; windowMs: number };
const buckets = new Map<string, Bucket>();
const MAX_KEYS = 5000;

export function allowHit(key: string, limit: number, windowMs: number): boolean {
    const now = Date.now();
    const hash = createHash("sha256").update(key).digest("hex");
    let bucket = buckets.get(hash);
    if (!bucket) {
        if (buckets.size >= MAX_KEYS) {
            for (const [k, value] of buckets) {
                if (value.hits.every(at => now - at >= value.windowMs)) buckets.delete(k);
            }
            // Never evict active counters to admit a new attacker-controlled key.
            if (buckets.size >= MAX_KEYS) return false;
        }
        bucket = { hits: [], windowMs };
        buckets.set(hash, bucket);
    }
    bucket.hits = bucket.hits.filter(at => now - at < bucket.windowMs);
    if (bucket.hits.length >= limit) return false;
    bucket.hits.push(now);
    return true;
}

export function resetRateLimit(): void { buckets.clear(); }
