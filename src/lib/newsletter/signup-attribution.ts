export type SignupPlacement = "footer" | "newsletter-page" | "comments";
export type SignupVisit = { source: string; medium?: string; campaign?: string; referrer?: string };
export type SignupAttribution = SignupVisit & { placement: SignupPlacement; page: string };

const PLACEMENTS = new Set(["footer", "newsletter-page", "comments"]);
const TAG = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/;
const HOST = /^(?=.{1,100}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?\.)+[a-zA-Z]{2,}$/;
const PRIVATE_PATH = /^\/(?:api|admin|ghost|members)(?:\/|$)|^\/blog\/p(?:\/|$)|^\/newsletter\/confirmed(?:\/|$)/;
const validPage = (page: unknown): page is string => typeof page === "string" && /^\/[a-zA-Z0-9/_-]{0,159}$/.test(page) && !PRIVATE_PATH.test(page);

/** Only an allowlist of public, bounded dimensions may enter Ghost member labels. */
export function normalizeAttribution(input: unknown): SignupAttribution | null {
    if (!input || typeof input !== "object") return null;
    const data = input as Record<string, unknown>;
    if (typeof data.placement !== "string" || !PLACEMENTS.has(data.placement) || !validPage(data.page)) return null;
    const source = typeof data.source === "string" && TAG.test(data.source) ? data.source : "unknown";
    const result: SignupAttribution = { placement: data.placement as SignupPlacement, page: data.page, source };
    for (const key of ["medium", "campaign"] as const) {
        if (typeof data[key] === "string" && TAG.test(data[key])) result[key] = data[key];
    }
    if (typeof data.referrer === "string" && HOST.test(data.referrer)) result.referrer = data.referrer;
    return result;
}

export function attributionLabels(input: unknown): string[] {
    const data = normalizeAttribution(input);
    if (!data) return [];
    return [
        `signup:${data.placement}`, `signup-page:${data.page}`, `signup-source:${data.source}`,
        ...(["medium", "campaign", "referrer"] as const).flatMap(key => data[key] ? [`signup-${key}:${data[key]}`] : []),
    ];
}

const VISIT_KEY = "vinteum:signup-visit:v1";

function currentVisit(): SignupVisit {
    const url = new URL(window.location.href);
    let referrer: string | undefined;
    try {
        const candidate = new URL(document.referrer);
        if (["https:", "http:"].includes(candidate.protocol) && candidate.hostname !== url.hostname && HOST.test(candidate.hostname)) referrer = candidate.hostname;
    } catch { /* No referrer is normal for direct and privacy-protected visits. */ }
    const utmSource = url.searchParams.get("utm_source");
    const source = utmSource && TAG.test(utmSource) ? utmSource : referrer && TAG.test(referrer) ? referrer : "direct";
    return normalizeAttribution({ placement: "footer", page: "/", source, referrer, medium: url.searchParams.get("utm_medium"), campaign: url.searchParams.get("utm_campaign") })!;
}

function visit(): SignupVisit {
    try {
        const stored = JSON.parse(window.sessionStorage.getItem(VISIT_KEY) ?? "null");
        if (stored && typeof stored.source === "string" && TAG.test(stored.source)) {
            const parsed = normalizeAttribution({ ...stored, placement: "footer", page: "/" });
            if (parsed) return parsed;
        }
    } catch { /* Storage can be unavailable in private browsing. */ }
    const data = currentVisit();
    // Store only allowlisted acquisition dimensions, never a full URL or email.
    const { source, medium, campaign, referrer } = data;
    const result = { source, ...(medium ? { medium } : {}), ...(campaign ? { campaign } : {}), ...(referrer ? { referrer } : {}) };
    try { window.sessionStorage.setItem(VISIT_KEY, JSON.stringify(result)); } catch { /* Attribution remains best effort. */ }
    return result;
}

/** Capture the first acquisition in this tab before navigating to another page. */
export function captureSignupVisit(): void {
    if (typeof window !== "undefined") visit();
}

export function readSignupAttribution(placement: SignupPlacement): SignupAttribution {
    if (typeof window === "undefined") return { placement, page: "/", source: "unknown" };
    const pathname = new URL(window.location.href).pathname;
    return { ...visit(), placement, page: validPage(pathname) ? pathname : "/" };
}
