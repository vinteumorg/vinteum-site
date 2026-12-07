import { createHash } from "node:crypto";
import { isIP } from "node:net";

export type FundingMail = { from: string; to: string; replyTo: string; subject: string; text: string; html: string };
type Config = { apiKey?: string; from?: string; to?: string };
type Dependencies = {
    config: () => Config;
    send: (mail: FundingMail, apiKey: string) => Promise<{ data?: { id?: string } | null; error?: unknown }>;
    now?: () => number;
};
const MAX_BYTES = 24_000;
const WINDOW = 15 * 60_000;
const escapeHtml = (s: string) => s.replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
const json = (body: object, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });

// Per-process abuse control; no raw IPs or addresses are stored or logged.
// A trusted reverse proxy must overwrite X-Real-IP. Multi-instance deployments
// need a shared limiter at the proxy (these buckets are not durable).
export function createFundingHandler({ config, send, now = Date.now }: Dependencies) {
    const buckets = new Map<string, { count: number; expires: number }>();
    const allowed = (key: string, limit: number) => {
        const time = now();
        for (const [k, v] of buckets) if (v.expires <= time) buckets.delete(k);
        const hash = createHash("sha256").update(key).digest("hex");
        const entry = buckets.get(hash);
        if (entry && entry.count >= limit) return false;
        if (!entry && buckets.size >= 10_000) return false;
        buckets.set(hash, { count: (entry?.count ?? 0) + 1, expires: entry?.expires ?? time + WINDOW });
        return true;
    };
    return async (req: Request): Promise<Response> => {
        const origin = req.headers.get("origin");
        if (origin) {
            try {
                if (new URL(origin).host !== (req.headers.get("host") ?? new URL(req.url).host)) return json({ error: "invalid_origin" }, 403);
            } catch { return json({ error: "invalid_origin" }, 403); }
        }
        if (!allowed(`ip:${req.headers.get("x-real-ip") ?? "unknown"}`, 10)) {
            return new Response(JSON.stringify({ error: "rate_limited" }), { status: 429, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "Retry-After": "900" } });
        }
        if (req.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return json({ error: "invalid_request" }, 415);
        if (Number(req.headers.get("content-length")) > MAX_BYTES) return json({ error: "too_large" }, 413);
        let body: Record<string, unknown>;
        try {
            const reader = req.body?.getReader();
            if (!reader) return json({ error: "invalid_request" }, 400);
            let size = 0;
            const chunks: Uint8Array[] = [];
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                size += value.byteLength;
                if (size > MAX_BYTES) { await reader.cancel(); return json({ error: "too_large" }, 413); }
                chunks.push(value);
            }
            const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return json({ error: "invalid_request" }, 400);
            body = parsed as Record<string, unknown>;
        } catch { return json({ error: "invalid_request" }, 400); }
        if (body.company !== undefined && body.company !== "") return json({ error: "invalid_request" }, 400);
        const kind = body.kind;
        if (kind !== "scholarship" && kind !== "fellowship") return json({ error: "invalid_fields" }, 400);
        const fields: Record<string, string> = {};
        const read = (key: string, max: number, required = true, multiline = false) => {
            const value = body[key] ?? "";
            if (typeof value !== "string" || value.length > max || (!multiline && /[\r\n]/.test(value)) || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/.test(value)) return false;
            fields[key] = value.trim();
            return !required || fields[key].length > 0;
        };
        if (!read("name", 120) || !read("email", 254) || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]{2,}$/.test(fields.email)) return json({ error: "invalid_fields" }, 400);
        const rows: [string, string][] = [["Name", fields.name], ["Email", fields.email]];
        if (kind === "scholarship") {
            if (!read("university", 200) || body.consent !== true) return json({ error: "invalid_fields" }, 400);
            rows.push(["University", fields.university], ["Contact consent", "yes — contact about research scholarship opportunities"]);
        } else {
            for (const key of ["background", "technicalExperience", "motivation"]) {
                if (!read(key, 4000, true, true)) return json({ error: "invalid_fields" }, 400);
            }
            for (const key of ["linkedin", "github", "otherLinks"]) {
                if (!read(key, 2000, false, key === "otherLinks")) return json({ error: "invalid_fields" }, 400);
                const links = fields[key].split(/\s+/).filter(Boolean);
                for (let i = 0; i < links.length; i++) {
                    try {
                        const url = new URL(/^[a-z][a-z\d+.-]*:/i.test(links[i]) ? links[i] : `https://${links[i]}`);
                        if (url.protocol !== "https:" || url.username || url.password || url.port || !url.hostname.includes(".") || isIP(url.hostname.replace(/[\[\]]/g, "")) || /\.(localhost|local|internal)$/i.test(url.hostname)) throw new Error();
                        links[i] = url.href;
                    } catch { return json({ error: "invalid_fields" }, 400); }
                }
                fields[key] = links.join("\n");
            }
            rows.push(["Background", fields.background], ["Technical experience", fields.technicalExperience], ["Why open-source Bitcoin development", fields.motivation], ["LinkedIn", fields.linkedin || "Not provided"], ["GitHub", fields.github || "Not provided"], ["Other links", fields.otherLinks || "Not provided"]);
        }
        if (body.locale !== "EN" && body.locale !== "BR") return json({ error: "invalid_fields" }, 400);
        rows.push(["Form language", body.locale]);
        if (!allowed(`email:${fields.email.toLowerCase()}`, 3)) return json({ error: "rate_limited" }, 429);
        const { apiKey, from, to } = config();
        if (!apiKey || !from || !to) return json({ error: "unavailable" }, 503);
        const mail: FundingMail = {
            from, to, replyTo: fields.email,
            subject: kind === "scholarship" ? "[Vinteum Funding] Research scholarship interest" : "[Vinteum Funding] Fellowship application",
            text: rows.map(([label, value]) => `${label}: ${value}`).join("\n\n"),
            html: rows.map(([label, value]) => `<p><strong>${label}:</strong> ${escapeHtml(value).replace(/\n/g, "<br/>")}</p>`).join(""),
        };
        try {
            const result = await send(mail, apiKey);
            if (result.error || !result.data?.id) return json({ error: "send_failed" }, 502);
        } catch { return json({ error: "send_failed" }, 502); }
        return json({ success: true });
    };
}
