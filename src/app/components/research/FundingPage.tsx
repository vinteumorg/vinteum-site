"use client";

import { useState, type FormEvent } from "react";
import { useLanguage } from "@/contexts/LanguageContext";
import { ResearchCard, ResearchCTA, ResearchHero, SectionHeading } from "./ResearchLayout";
import styles from "./research.module.css";

type Kind = "fellowship" | "scholarship";

function FundingForm({ kind }: { kind: Kind }) {
    const { t, locale } = useLanguage();
    const [status, setStatus] = useState<"idle" | "sending" | "success" | "error" | "limited">("idle");
    const key = "research.funding.form.";
    async function submit(event: FormEvent<HTMLFormElement>) {
        event.preventDefault();
        if (status === "sending") return;
        const values = Object.fromEntries(new FormData(event.currentTarget).entries());
        setStatus("sending");
        try {
            const response = await fetch("/api/funding/submit", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ ...values, kind, locale, consent: values.consent === "on" }),
            });
            const body = await response.json();
            setStatus(response.ok && body.success === true ? "success" : response.status === 429 ? "limited" : "error");
        } catch { setStatus("error"); }
    }
    function field(name: string, maxLength: number, required = true, multiline = false) {
        const id = `${kind}-${name}`;
        const props = { id, name, required, maxLength, className: styles.field };
        return <label htmlFor={id} key={name}><span>{t(key + name)}</span>{multiline
            ? <textarea {...props} rows={4} />
            : <input {...props} type={name === "email" ? "email" : "text"} autoComplete={name === "name" ? "name" : name === "email" ? "email" : "off"} />}</label>;
    }
    return <section className={`${styles.section} ${styles.intake}`} id={`${kind}-form`} aria-labelledby={`${kind}-title`}>
        <h2 id={`${kind}-title`}>{t(key + (kind === "fellowship" ? "fellowshipTitle" : "scholarshipTitle"))}</h2>
        <p>{t(key + "required")}</p>
        {status === "success" ? <p role="status" className={styles.notice}>{t(key + "success")}</p> : <form onSubmit={submit} className={styles.form} aria-busy={status === "sending"}>
            <div className={styles.trap} aria-hidden="true"><label htmlFor={`${kind}-company`}>Company</label><input id={`${kind}-company`} name="company" tabIndex={-1} autoComplete="off" /></div>
            {field("name", 120)}
            {field("email", 254)}
            {kind === "scholarship" ? <>
                {field("university", 200)}
                <div className={styles.consent}><input id="scholarship-consent" type="checkbox" name="consent" required /><label htmlFor="scholarship-consent">{t(key + "consent")}</label></div>
            </> : <>
                {field("background", 4000, true, true)}
                {field("technicalExperience", 4000, true, true)}
                {field("motivation", 4000, true, true)}
                <p>{t(key + "linksHint")}</p>
                {field("linkedin", 2000, false)}
                {field("github", 2000, false)}
                {field("otherLinks", 2000, false, true)}
                <p>{t(key + "purpose")}</p>
            </>}
            {(status === "error" || status === "limited") && <p role="alert" className={styles.error}>{t(key + (status === "limited" ? "rateLimited" : "error"))}</p>}
            <ResearchCTA type="submit" disabled={status === "sending"}>{t(key + (status === "sending" ? "sending" : kind === "scholarship" ? "interest" : "submit"))}</ResearchCTA>
        </form>}
    </section>;
}

export function FundingPage() {
    const { t, locale } = useLanguage();
    return <div className={styles.page} lang={locale === "BR" ? "pt-BR" : "en"}>
        <ResearchHero title={<>{t("research.funding.titleStart")}<br className="hidden sm:block" /> <span>{t("research.funding.titleAccent")}</span></>} description={t("research.funding.desc")} />
        <section className={styles.section}>
            <SectionHeading title={t("research.funding.paths")} caption={t("research.funding.pathsDesc")} />
            <div className={`${styles.cards} ${styles.funding}`}>
                {(["fellowship", "grants", "scholarships"] as const).map(kind => <ResearchCard key={kind} title={t(`research.funding.${kind}.title`)} description={t(`research.funding.${kind}.desc`)}>
                    <p>{t(`research.funding.${kind}.more`)}</p>
                    {kind === "fellowship" && <ResearchCTA href="#fellowship-form">{t("research.funding.fellowship.cta")}</ResearchCTA>}
                    {kind === "scholarships" && <><span className={styles.notice}>{t("research.funding.form.comingSoon")}</span><ResearchCTA href="#scholarship-form">{t("research.funding.form.interest")}</ResearchCTA></>}
                </ResearchCard>)}
            </div>
        </section>
        <FundingForm kind="scholarship" />
        <FundingForm kind="fellowship" />
    </div>;
}
