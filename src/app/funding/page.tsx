import { FundingPage } from "@/app/components/research/FundingPage";
import { researchMetadata } from "@/lib/research-metadata";
import en from "@/i18n/locales/en.json";

const { title, desc } = en.research.funding;
export const metadata = researchMetadata("/funding", title, desc);

export default function Page() {
    return <FundingPage />;
}
