import { Resend } from "resend";
import { createFundingHandler } from "@/lib/funding/handler";

export const runtime = "nodejs";
export const POST = createFundingHandler({
    config: () => ({
        apiKey: process.env.RESEND_API_KEY,
        from: process.env.RESEND_FROM_EMAIL,
        to: process.env.FUNDING_TO_EMAIL || process.env.RESEND_TO_EMAIL,
    }),
    send: async (mail, apiKey) => new Resend(apiKey).emails.send(mail),
});
