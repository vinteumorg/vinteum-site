type CommentsEnvironment = { GHOST_COMMENTS_ENABLED?: string; GHOST_COMMENTS_ORIGIN?: string; GHOST_URL?: string };

/** Server-only opt-in. The Ghost frontend bridge must be deployed before enabling. */
export function getCommentsOrigin(env: CommentsEnvironment = {
    GHOST_COMMENTS_ENABLED: process.env.GHOST_COMMENTS_ENABLED,
    GHOST_COMMENTS_ORIGIN: process.env.GHOST_COMMENTS_ORIGIN,
    GHOST_URL: process.env.GHOST_URL,
}): string | null {
    if (env.GHOST_COMMENTS_ENABLED !== "true") return null;
    try {
        const url = new URL(env.GHOST_COMMENTS_ORIGIN ?? env.GHOST_URL ?? "");
        const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
        if (url.protocol !== "https:" && !(loopback && url.protocol === "http:")) return null;
        if (url.username || url.password || url.pathname !== "/" || url.search || url.hash) return null;
        return url.origin;
    } catch {
        return null;
    }
}

/** Never forward article query strings, credentials, or arbitrary paths to Ghost. */
export function buildCommentsUrl(origin: string, slug: string, visit?: { source: string; medium?: string; campaign?: string; referrer?: string }): string | null {
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/i.test(slug)) return null;
    const url = new URL(`/${slug}/?vinteum_comments=1`, origin);
    for (const key of ["source", "medium", "campaign", "referrer"] as const) {
        const value = visit?.[key];
        const safe = key === "referrer" ? /^(?=.{1,100}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/ : /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
        if (typeof value === "string" && safe.test(value)) url.searchParams.set(`signup_${key}`, value);
    }
    return url.href;
}

export function getCommentsFrameHeight(data: unknown): number | null {
    if (!data || typeof data !== "object") return null;
    const message = data as { type?: unknown; height?: unknown };
    if (message.type !== "vinteum:comments:resize" || typeof message.height !== "number" || !Number.isFinite(message.height)) return null;
    return Math.max(320, Math.min(12000, Math.ceil(message.height)));
}
