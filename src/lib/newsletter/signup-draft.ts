export type SignupDraft = { name: string; email: string; company: string };
type DraftStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const KEY = "vinteum:article-signup-draft:v1";
const TTL = 120_000;
const scheduleExpiry = (callback: () => void) => {
    const timer = setTimeout(callback, TTL);
    // Do not keep a server/test process alive. Browsers return a numeric timer.
    if (typeof timer === "object" && "unref" in timer) timer.unref();
};

function validFields(input: unknown): input is SignupDraft {
    if (!input || typeof input !== "object") return false;
    const data = input as Record<string, unknown>;
    return typeof data.name === "string" && data.name.length <= 120
        && typeof data.email === "string" && data.email.length <= 254
        && data.company === "";
}

/** A short-lived, single-use article → newsletter handoff, not an enrollment.
 * The in-memory expiry also binds it to this JS context: a copied tab or reload
 * cannot consume sessionStorage left by a different page instance.
 */
export function createSignupDraftHandoff(
    getStorage: () => DraftStorage,
    now = Date.now,
    schedule: (callback: () => void) => void = scheduleExpiry,
) {
    let pendingExpiry: number | null = null;
    let generation = 0;
    const clear = () => {
        pendingExpiry = null;
        ++generation;
        try { getStorage().removeItem(KEY); } catch { /* Storage may be disabled. */ }
    };
    return {
        save(input: SignupDraft): boolean {
            clear();
            // Never trim/truncate a filled trap or turn it into a clean draft.
            if (!validFields(input)) return false;
            try {
                const expiresAt = now() + TTL;
                getStorage().setItem(KEY, JSON.stringify({ name: input.name, email: input.email, company: "", expiresAt }));
                pendingExpiry = expiresAt;
                const current = generation;
                schedule(() => { if (generation === current) clear(); });
                return true;
            } catch { clear(); return false; }
        },
        take(): SignupDraft | null {
            const expectedExpiry = pendingExpiry;
            pendingExpiry = null;
            ++generation;
            try {
                const raw = getStorage().getItem(KEY);
                // Clear before parsing/using even a malformed or expired draft.
                getStorage().removeItem(KEY);
                if (expectedExpiry === null || !raw || raw.length > 4096) return null;
                const data: unknown = JSON.parse(raw);
                if (!validFields(data)) return null;
                const expiresAt = (data as SignupDraft & { expiresAt?: unknown }).expiresAt;
                if (expiresAt !== expectedExpiry || expectedExpiry <= now()) return null;
                return { name: data.name, email: data.email, company: "" };
            } catch { return null; }
        },
    };
}

const articleSignupDraft = createSignupDraftHandoff(() => window.sessionStorage);

/** Ghost can omit name or use data-members-* rather than HTML name attributes. */
export function handoffGhostSignup(
    form: HTMLFormElement,
    navigate: (href: string) => void,
    handoff = articleSignupDraft,
): boolean {
    const email = form.querySelector<HTMLInputElement>('input[data-members-email], input[name="email"]')?.value ?? "";
    const name = form.querySelector<HTMLInputElement>('input[data-members-name], input[name="name"]')?.value ?? "";
    const trapped = Array.from(form.querySelectorAll<HTMLInputElement>('input[name="company"]')).some(input => input.value !== "");
    if (!handoff.save({ name, email, company: trapped ? "blocked" : "" })) return false;
    navigate("/newsletter");
    return true;
}

/** Each newsletter mount owns its snapshot; no donor or later mount reuses it. */
export function createSignupDraftStore(handoff = articleSignupDraft) {
    let snapshot: SignupDraft | null = null;
    let consumed = false;
    return {
        getServerSnapshot: () => null,
        getSnapshot: () => snapshot,
        subscribe(listener: () => void) {
            if (!consumed) {
                consumed = true;
                snapshot = handoff.take();
                if (snapshot) listener();
            }
            return () => {};
        },
    };
}
