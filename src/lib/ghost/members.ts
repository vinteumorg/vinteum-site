import "server-only";
import { ghostAdminToken } from "./admin";
import { attributionLabels, type SignupAttribution } from "../newsletter/signup-attribution";

export interface GhostMemberRef {
    id: string;
    email: string;
}

interface MembersResponse {
    members?: { id: string; email: string; newsletters?: { id: string }[] }[];
}

function adminConfig(): { url: string; token: string } | null {
    const url = process.env.GHOST_URL;
    const key = process.env.GHOST_ADMIN_API_KEY;
    if (!url || !key) return null;
    return { url: `${url}/ghost/api/admin`, token: ghostAdminToken(key) };
}

async function ghostFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const config = adminConfig();
    if (!config) throw new Error("Ghost Admin API is not configured");

    return fetch(`${config.url}${path}`, {
        ...init,
        headers: {
            "Content-Type": "application/json",
            Authorization: `Ghost ${config.token}`,
            ...(init.headers as Record<string, string> | undefined),
        },
        cache: "no-store",
    });
}

function matchingMember(data: MembersResponse, email: string): GhostMemberRef | null {
    const member = data.members?.find((member) =>
        typeof member.email === "string" && member.email.toLowerCase() === email.toLowerCase()
    );
    return member && /^[a-f0-9]{24}$/i.test(member.id) ? { id: member.id, email: member.email } : null;
}

/** Called only after ownership verification; labels are written on creation only. */
export async function ensureMember(email: string, name: string, attribution?: SignupAttribution | null): Promise<GhostMemberRef | null> {
    // NQL strings use single quotes, not JSON double quotes. Escape both quote
    // characters as Ghost's own newsletter-name filter does; backslashes are literal.
    const literal = email.replace(/(["'])/g, "\\$1");
    const path = `/members/?filter=${encodeURIComponent(`email:'${literal}'`)}`;
    const find = await ghostFetch(path);
    if (!find.ok) return null;
    const existing = (await find.json()) as MembersResponse;
    if (existing.members?.length) return matchingMember(existing, email);

    const create = await ghostFetch("/members/", {
        method: "POST",
        body: JSON.stringify({ members: [{
            email, ...(name ? { name } : {}), newsletters: [], subscribed: false,
            labels: attributionLabels(attribution).map((name) => ({ name })),
        }] }),
    });

    if (create.ok) return matchingMember((await create.json()) as MembersResponse, email);

    // Another verified flow may have created the member between lookup/create.
    // Never update labels on the winner of that race.
    if (create.status === 422) {
        const retry = await ghostFetch(path);
        if (!retry.ok) return null;
        return matchingMember((await retry.json()) as MembersResponse, email);
    }

    return null;
}

/**
 * Adds the member to the given newsletters. Ghost stores the subscription as a
 * relation, so repeating the call is idempotent.
 */
export async function subscribeMember(memberId: string, newsletterIds: string[], expectedEmail?: string): Promise<boolean> {
    if (!/^[a-f0-9]{24}$/i.test(memberId)) return false;

    const current = await ghostFetch(`/members/${memberId}/`);
    if (!current.ok) return false;
    const data = (await current.json()) as MembersResponse;
    const member = data.members?.[0];
    if (!member || member.id !== memberId) return false;
    if (expectedEmail && !matchingMember(data, expectedEmail)) return false;
    const ids = [...new Set([
        ...(member.newsletters ?? []).map(({ id }) => id),
        ...newsletterIds,
    ])];

    const res = await ghostFetch(`/members/${memberId}/`, {
        method: "PUT",
        body: JSON.stringify({
            // Do not send labels/name: existing acquisition and profile stay intact.
            members: [{ subscribed: true, newsletters: ids.map((id) => ({ id })) }],
        }),
    });

    return res.ok;
}
