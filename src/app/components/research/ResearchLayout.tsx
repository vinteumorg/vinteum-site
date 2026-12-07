"use client";

import type { ReactNode, ComponentProps } from "react";
import { CTAButton } from "../shared/CTAButton";
import styles from "./research.module.css";

// Funding uses the Research preview's hero, heading and cards, without importing
// its other routes, project data, or call-to-action destinations.
export function ResearchHero({ title, description }: { title: ReactNode; description: string }) {
    return <header className={`${styles.hero} ${styles.gridHero}`}>
        <div className={styles.heroInner}><h1>{title}</h1><p>{description}</p></div>
    </header>;
}

export function SectionHeading({ title, caption }: { title: string; caption?: string }) {
    return <div className={styles.heading}>
        <h2>{title}</h2>
        {caption && <p>{caption}</p>}
    </div>;
}

export function ResearchCard({ title, description, children }: { title: string; description: string; children?: ReactNode }) {
    return <article className={styles.card}>
        <h3>{title}</h3><p>{description}</p>{children}
    </article>;
}

export function ResearchCTA(props: ComponentProps<typeof CTAButton>) {
    return <CTAButton {...props} className={`${styles.cta} ${props.className ?? ""}`} />;
}
