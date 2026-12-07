import { NextRequest, NextResponse } from "next/server";
import { isIP } from "node:net";
import { senderReady, sendConfirmation } from "../../../../lib/newsletter/confirmation-sender.mjs";
import { signConfirmation } from "@/lib/newsletter/confirm-token";
import { normalizeAttribution } from "@/lib/newsletter/signup-attribution";
import { allowHit } from "@/lib/rate-limit";

// Signup only emails a signed request. Member creation, attribution and
// subscription all wait until the address owner opens the confirmation link.
const LIMITS = { name: 120, email: 254, newsletters: 5 };

// Deliberately permissive: rejects only what is obviously not an address.
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const NEWSLETTER_ID = /^[a-f0-9]{24}$/i;

const IP_WINDOW_MS = 15 * 60 * 1000;
const IP_MAX = 5;
// A confirmation mail is sent before anyone proves they own the address, so the
// per-address cap is what keeps the form from being used to mail-bomb a person.
const EMAIL_WINDOW_MS = 24 * 60 * 60 * 1000;
const EMAIL_MAX = 3;

const asText = (value: unknown, max: number) =>
    typeof value === "string" ? value.replace(/[\r\n]+/g, " ").trim().slice(0, max) : "";

function clientIp(req: NextRequest): string {
    if (process.env.NEWSLETTER_TRUST_PROXY !== "true" || process.env.NEWSLETTER_PROXY_IP_HEADER !== "x-real-ip") return "global";
    const value = req.headers.get("x-real-ip")?.trim() || "";
    return isIP(value) ? value : "global";
}

export async function POST(req: NextRequest) {
    if (!senderReady()) {
        return NextResponse.json({ error: "Newsletter unavailable" }, { status: 503 });
    }

    let body: Record<string, unknown>;
    try {
        const reader = req.body?.getReader();
        const chunks: Uint8Array[] = [];
        let size = 0;
        if (reader) {
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                size += value.byteLength;
                if (size > 16384) {
                    await reader.cancel();
                    return NextResponse.json({ error: "Request body too large" }, { status: 413 });
                }
                chunks.push(value);
            }
        }
        body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (!body || typeof body !== "object" || Array.isArray(body)) {
            return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
        }
    } catch {
        return NextResponse.json({ error: "Invalid request body" }, { status: 400 });
    }

    // Honeypot: rendered off-screen and never filled by a human. Answer with
    // success so a bot cannot probe for the rule and retry without the field.
    if (asText(body.company, 1) !== "") {
        return NextResponse.json({ success: true });
    }

    if (!allowHit(`newsletter:ip:${clientIp(req)}`, IP_MAX, IP_WINDOW_MS)) {
        return NextResponse.json({ error: "Too many requests" }, { status: 429 });
    }

    const email = asText(body.email, LIMITS.email).toLowerCase();
    const name = asText(body.name, LIMITS.name);

    if (!EMAIL.test(email)) {
        return NextResponse.json({ error: "Invalid email address" }, { status: 400 });
    }

    const requested = Array.isArray(body.newsletters) ? body.newsletters : [];
    const newsletters = [
        ...new Set(
            requested.filter(
                (id): id is string => typeof id === "string" && NEWSLETTER_ID.test(id)
            )
        ),
    ].slice(0, LIMITS.newsletters);

    if (newsletters.length === 0) {
        return NextResponse.json({ error: "No newsletter selected" }, { status: 400 });
    }

    // Silently accept instead of reporting the cap: telling a caller that an
    // address is throttled also tells them the address reached us before.
    if (!allowHit(`newsletter:email:${email}`, EMAIL_MAX, EMAIL_WINDOW_MS)) {
        return NextResponse.json({ success: true, pendingConfirmation: true });
    }

    // No Ghost writes until the recipient proves ownership. Otherwise even an
    // abandoned request could acquire labels or Ghost's default newsletters.
    const token = signConfirmation({
        email, name, newsletters, attribution: normalizeAttribution(body.attribution),
    });
    try {
        await sendConfirmation(token, email);
    } catch {
        return NextResponse.json({ error: "Failed to send confirmation" }, { status: 503 });
    }

    return NextResponse.json({ success: true, pendingConfirmation: true });
}
