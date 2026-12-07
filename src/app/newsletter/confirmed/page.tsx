import ConfirmationResult from "./ConfirmationResult";

export default async function NewsletterConfirmedPage({ searchParams }: {
    searchParams: Promise<{ status?: string | string[] }>;
}) {
    const { status } = await searchParams;
    const result = status === "ok" ? "ok" : status === "error" ? "error" : "invalid";
    return <ConfirmationResult status={result} />;
}
