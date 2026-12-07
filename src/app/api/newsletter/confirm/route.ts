import { NextRequest, NextResponse } from "next/server";
import { ensureMember, subscribeMember } from "@/lib/ghost/members";
import { confirmationReady, verifyConfirmation } from "@/lib/newsletter/confirm-token";

const siteUrl = () => (process.env.NEXT_PUBLIC_SITE_URL ?? "https://www.vinteum.org").replace(/\/+$/, "");

// The link in the confirmation email points here. Opening it is what adds the
// address to the newsletter, so a forged signup never reaches the list.
export async function GET(req: NextRequest) {
    const token = req.nextUrl.searchParams.get("token") ?? "";
    const base = siteUrl();

    if (!confirmationReady()) return NextResponse.redirect(`${base}/newsletter/confirmed?status=error`, 303);
    const confirmation = verifyConfirmation(token);
    if (!confirmation) {
        return NextResponse.redirect(`${base}/newsletter/confirmed?status=invalid`, 303);
    }

    let subscribed = false;
    try {
        const member = confirmation.memberId
            ? { id: confirmation.memberId, email: confirmation.email }
            : await ensureMember(confirmation.email, confirmation.name ?? "", confirmation.attribution);
        subscribed = member ? await subscribeMember(member.id, confirmation.newsletters, confirmation.email) : false;
    } catch {
        // A temporary Ghost failure must not discard the signed request; retrying
        // the same link is safe and never changes an existing member's labels.
        subscribed = false;
    }

    return NextResponse.redirect(
        `${base}/newsletter/confirmed?status=${subscribed ? "ok" : "error"}`,
        303
    );
}
