import { normalizeAttribution, type SignupAttribution } from "./signup-attribution";
import { signConfirmation as signCore, verifyConfirmation as verifyCore } from "./confirmation-core.mjs";
export { confirmationTtlMs, confirmationReady } from "./confirmation-core.mjs";
export interface NewsletterConfirmation {
    memberId?: string;
    email: string;
    name?: string;
    newsletters: string[];
    attribution?: SignupAttribution | null;
    expiresAt: number;
}
export function signConfirmation(input: Omit<NewsletterConfirmation, "expiresAt">): string {
    return signCore({ ...input, attribution: normalizeAttribution(input.attribution) });
}
export function verifyConfirmation(token: string): NewsletterConfirmation | null {
    const result = verifyCore(token);
    return result ? { ...result, attribution: normalizeAttribution(result.attribution) } : null;
}
