import type { Metadata } from "next";

export function researchMetadata(path: string, title: string, description: string): Metadata {
    const pageTitle = `${title} | Vinteum`;
    return {
        title: pageTitle,
        description,
        alternates: { canonical: path },
        openGraph: {
            title: pageTitle,
            description,
            url: path,
            siteName: "Vinteum",
            type: "website",
            locale: "en_US",
            alternateLocale: ["pt_BR"],
            images: [{ url: "/assets/images/og-image.png", width: 1200, height: 630 }],
        },
    };
}
