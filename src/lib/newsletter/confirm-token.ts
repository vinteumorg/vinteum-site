import crypto from "node:crypto";
import { normalizeAttribution, type SignupAttribution } from "./signup-attribution";

export interface NewsletterConfirmation {
    // Legacy links issued before deferred creation still work for their 48h TTL.
    memberId?: string;
    email: string;
    name?: string;
    newsletters: string[];
    attribution?: SignupAttribution | null;
    expiresAt: number;
}

const TTL_MS = 48 * 60 * 60 * 1000;

function secret(): string {
    const value = process.env.NEWSLETTER_CONFIRM_SECRET;
    if (!value || value.length < 32) {
        throw new Error("NEWSLETTER_CONFIRM_SECRET is missing or too short");
    }
    return value;
}

function sign(payload: string): string {
    return crypto.createHmac("sha256", secret()).update(payload).digest("base64url");
}

export function confirmationTtlMs(): number {
    return TTL_MS;
}

/**
 * Builds a signed, self-contained confirmation token. Nothing is stored server
 * side, so a link keeps working across restarts and across the two machines
 * (site and Ghost) involved in the signup.
 */
export function signConfirmation(input: Omit<NewsletterConfirmation, "expiresAt">): string {
    const payload = Buffer.from(
        JSON.stringify({
            ...(input.memberId !== undefined ? { memberId: input.memberId } : {}),
            email: input.email,
            ...(input.name !== undefined ? { name: input.name } : {}),
            newsletters: input.newsletters,
            attribution: normalizeAttribution(input.attribution),
            expiresAt: Date.now() + TTL_MS,
        }),
        "utf8"
    ).toString("base64url");

    return `${payload}.${sign(payload)}`;
}

export function verifyConfirmation(token: string): NewsletterConfirmation | null {
    if (typeof token !== "string" || token.length > 8192) return null;
    const [payload, signature, extra] = token.split(".");
    if (!payload || !signature || extra !== undefined) return null;

    const expected = sign(payload);
    const given = Buffer.from(signature);
    const want = Buffer.from(expected);
    if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) return null;

    let data: NewsletterConfirmation;
    try {
        data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    } catch {
        return null;
    }

    if (
        !data || typeof data !== "object" || Array.isArray(data) ||
        (data.memberId !== undefined &&
            (typeof data.memberId !== "string" || !/^[a-f0-9]{24}$/i.test(data.memberId))) ||
        typeof data.email !== "string" || data.email.length > 254 ||
        !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(data.email) ||
        (data.name !== undefined && (typeof data.name !== "string" || data.name.length > 120 || /[\r\n]/.test(data.name))) ||
        typeof data.expiresAt !== "number" || !Number.isFinite(data.expiresAt) ||
        data.expiresAt <= Date.now() || data.expiresAt > Date.now() + TTL_MS ||
        !Array.isArray(data.newsletters) || data.newsletters.length === 0 || data.newsletters.length > 5 ||
        data.newsletters.some((id) => typeof id !== "string" || !/^[a-f0-9]{24}$/i.test(id))
    ) {
        return null;
    }

    return {
        ...(data.memberId ? { memberId: data.memberId } : {}),
        email: data.email,
        ...(data.name !== undefined ? { name: data.name } : {}),
        newsletters: [...new Set(data.newsletters)],
        attribution: normalizeAttribution(data.attribution),
        expiresAt: data.expiresAt,
    };
}
