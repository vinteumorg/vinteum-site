import { Resend } from "resend";
import { confirmationReady } from "./confirmation-core.mjs";

// Shared by Next signup and the trusted donation outbox; never calls our public
// endpoint or Ghost. The caller supplies only the allowlisted signed request.
export function senderReady(env = process.env) {
    return confirmationReady(env) && !!(env.GHOST_URL && env.GHOST_ADMIN_API_KEY && env.RESEND_API_KEY && env.RESEND_FROM_EMAIL);
}
export async function sendConfirmation(token, address, { idempotencyKey } = {}) {
    if (!senderReady()) throw new Error("Newsletter unavailable");
    const base = new URL(process.env.NEXT_PUBLIC_SITE_URL || "https://www.vinteum.org");
    if (!['https:', 'http:'].includes(base.protocol) || base.username || base.password || base.pathname !== '/' || base.search || base.hash) throw new Error("Newsletter unavailable");
    // SDK-supported sandbox override; reject credentials and non-HTTP transports.
    if (process.env.RESEND_BASE_URL) {
        const transport = new URL(process.env.RESEND_BASE_URL);
        if (!['https:', 'http:'].includes(transport.protocol) || transport.username || transport.password || transport.search || transport.hash) throw new Error("Newsletter unavailable");
    }
    const url = `${base.origin}/api/newsletter/confirm?token=${encodeURIComponent(token)}`;
    const resend = new Resend(process.env.RESEND_API_KEY);
    const { data, error } = await resend.emails.send({
        from: process.env.RESEND_FROM_EMAIL,
        to: address,
        replyTo: "newsletter@vinteum.org",
        subject: "Confirme sua inscrição na newsletter da Vinteum / Confirm your subscription",
        text: [
            "Falta um passo para você receber a newsletter da Vinteum.",
            "Confirme sua inscrição abrindo este link:", url,
            "Se você não pediu essa inscrição, ignore este e-mail: o endereço não será adicionado à lista.",
            "", "One step left to receive the Vinteum newsletter.",
            "Confirm your subscription by opening this link:", url,
            "If you did not request this, ignore this email and the address will not be added to the list.",
        ].join("\n\n"),
    }, { ...(idempotencyKey ? { idempotencyKey } : {}), signal: AbortSignal.timeout(12000) });
    if (error || typeof data?.id !== "string" || !data.id.trim()) throw new Error("Confirmation delivery failed");
}
