"use client";

import { useState, useSyncExternalStore } from "react";
import { useLanguage } from "@/contexts/LanguageContext";
import { SectionTitle } from "../shared/SectionTitle";
import type { GhostNewsletter } from "@/lib/ghost";
import { readSignupAttribution } from "@/lib/newsletter/signup-attribution";
import { createSignupDraftStore, type SignupDraft } from "@/lib/newsletter/signup-draft";

type FormState = "idle" | "sending" | "success" | "error";

const BENEFIT_KEYS = [
    "newsletter.benefits.item1",
    "newsletter.benefits.item2",
    "newsletter.benefits.item3",
    "newsletter.benefits.item4",
];

interface NewsletterFormSectionProps {
    newsletters: GhostNewsletter[];
}

export function NewsletterFormSection({ newsletters }: NewsletterFormSectionProps) {
    const { t } = useLanguage();

    const [draftStore] = useState(() => createSignupDraftStore());
    const draft = useSyncExternalStore(draftStore.subscribe, draftStore.getSnapshot, draftStore.getServerSnapshot);
    // Typed edits win over the one-time prefill, including deliberately emptied
    // fields. The server and initial hydration snapshot remain empty.
    const [edits, setForm] = useState<Partial<SignupDraft>>({});
    const form: SignupDraft = { name: "", email: "", company: "", ...draft, ...edits };
    const [selected, setSelected] = useState<string[]>(() => newsletters.map((nl) => nl.id));
    const [status, setStatus] = useState<FormState>("idle");

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        setForm((prev) => ({ ...prev, [e.target.name]: e.target.value }));
    };

    const toggleNewsletter = (id: string) => {
        setSelected((prev) =>
            prev.includes(id) ? prev.filter((k) => k !== id) : [...prev, id]
        );
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (selected.length === 0) return;
        setStatus("sending");
        try {
            const res = await fetch("/api/newsletter/subscribe", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ name: form.name, email: form.email, newsletters: selected, company: form.company, attribution: readSignupAttribution("newsletter-page") }),
            });
            if (res.ok) {
                setStatus("success");
                setForm({ name: "", email: "", company: "" });
            } else {
                setStatus("error");
            }
        } catch {
            setStatus("error");
        }
    };

    const inputClass =
        "w-full bg-transparent border-b border-foreground/20 text-foreground placeholder:text-foreground/40 pb-2 focus:outline-none focus:border-primary transition-colors font-poppins text-sm";

    return (
        <section className="relative w-full py-12 md:py-28">
            <div className="max-w-7xl mx-auto px-8 md:px-14 lg:px-20">
                <div className="flex flex-col lg:flex-row gap-5 lg:items-start">

                    <div className="lg:w-[45%] rounded-[30px] border border-primary/20 backdrop-blur-sm bg-[rgba(49,66,45,0.12)] shadow-[0_8px_32px_rgba(0,0,0,0.3)] p-8 md:p-10 flex flex-col gap-8">
                        <div className="flex flex-col gap-4">
                            {BENEFIT_KEYS.map((key) => (
                                <div
                                    key={key}
                                    className="flex items-start gap-4 rounded-2xl border border-primary/20 bg-[rgba(49,66,45,0.12)] px-6 py-5"
                                >
                                    <span className="mt-0.5 shrink-0 w-5 h-5 rounded-full border border-primary flex items-center justify-center" aria-hidden="true">
                                        <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                                            <circle cx="5" cy="5" r="3" fill="#91FFAE" />
                                        </svg>
                                    </span>
                                    <p className="font-space-mono text-sm font-normal text-foreground leading-[1.7]">
                                        {t(key)}
                                    </p>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="lg:w-[55%] rounded-[30px] border border-primary/20 backdrop-blur-sm bg-[rgba(49,66,45,0.12)] shadow-[0_8px_32px_rgba(0,0,0,0.3)] p-8 md:p-10">
                        <SectionTitle className="text-left mb-4">
                            {t("newsletter.form.title")}
                        </SectionTitle>

                        <p className="font-poppins text-sm text-foreground/60 leading-relaxed mb-10">
                            {t("newsletter.form.subtitle")}
                        </p>

                        {status === "success" ? (
                            <div className="flex flex-col items-center justify-center py-16 gap-4 text-center">
                                <span className="w-14 h-14 rounded-full bg-primary/20 border border-primary flex items-center justify-center">
                                    <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="#91FFAE" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
                                        <path d="M20 6L9 17l-5-5" />
                                    </svg>
                                </span>
                                <p className="font-poppins text-foreground text-base">{t("newsletter.form.success")}</p>
                            </div>
                        ) : (
                            <form onSubmit={handleSubmit} className="flex flex-col gap-8">
                                {/* Honeypot: positioned off-screen rather than display:none,
                                    because bots skip fields they can detect as hidden but will
                                    fill one that is merely out of view. A human never reaches
                                    it, and the API drops any submission that arrives filled. */}
                                <div
                                    aria-hidden="true"
                                    className="absolute left-[-9999px] top-auto h-px w-px overflow-hidden"
                                >
                                    <label htmlFor="newsletter-page-company">Company</label>
                                    <input
                                        id="newsletter-page-company"
                                        type="text"
                                        name="company"
                                        value={form.company}
                                        onChange={handleChange}
                                        tabIndex={-1}
                                        autoComplete="off"
                                    />
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-8">
                                    <div className="flex flex-col gap-2">
                                        <label className="font-poppins text-xs text-foreground/60 uppercase tracking-widest">
                                            {t("newsletter.form.name")}
                                        </label>
                                        <input
                                            type="text"
                                            name="name"
                                            value={form.name}
                                            onChange={handleChange}
                                            placeholder={t("newsletter.form.namePlaceholder")}
                                            required
                                            className={inputClass}
                                        />
                                    </div>

                                    <div className="flex flex-col gap-2">
                                        <label className="font-poppins text-xs text-foreground/60 uppercase tracking-widest">
                                            {t("newsletter.form.email")}
                                        </label>
                                        <input
                                            type="email"
                                            name="email"
                                            value={form.email}
                                            onChange={handleChange}
                                            placeholder={t("newsletter.form.emailPlaceholder")}
                                            required
                                            className={inputClass}
                                        />
                                    </div>
                                </div>

                                {newsletters.length > 0 && (
                                    <div className="flex flex-col gap-3">
                                        <span className="font-poppins text-xs text-foreground/60 uppercase tracking-widest">
                                            {t("footer.newsletter.chooseLabel")}
                                        </span>
                                        {newsletters.map((nl) => (
                                            <label key={nl.id} className="flex items-center gap-3 cursor-pointer group">
                                                <span className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${selected.includes(nl.id) ? "bg-primary border-primary" : "border-foreground/30 group-hover:border-primary/60"}`}>
                                                    {selected.includes(nl.id) && (
                                                        <svg width="10" height="10" viewBox="0 0 10 10" fill="none" stroke="#172719" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                                                            <path d="M2 5l2 2 4-4" />
                                                        </svg>
                                                    )}
                                                </span>
                                                <input
                                                    type="checkbox"
                                                    className="sr-only"
                                                    checked={selected.includes(nl.id)}
                                                    onChange={() => toggleNewsletter(nl.id)}
                                                />
                                                <span className="font-poppins text-sm text-foreground/80">{nl.name}</span>
                                            </label>
                                        ))}
                                    </div>
                                )}

                                {status === "error" && (
                                    <p className="font-poppins text-sm text-red-400">
                                        {t("newsletter.form.error")}
                                    </p>
                                )}

                                <div>
                                    <button
                                        type="submit"
                                        disabled={status === "sending" || selected.length === 0}
                                        className="inline-flex items-center gap-3 pl-6 pr-2 py-2 rounded-[10px] bg-[#91FFAE] hover:bg-primary-hover transition-colors duration-200 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                                    >
                                        <span className="font-poppins text-base font-medium text-[#172719] whitespace-nowrap">
                                            {status === "sending" ? t("newsletter.form.sending") : t("newsletter.form.cta")}
                                        </span>
                                        <span className="w-9 h-9 rounded-lg bg-[#59D279] flex items-center justify-center shrink-0">
                                            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#172719" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                                                <path d="M7 17L17 7M17 7H7M17 7v10" />
                                            </svg>
                                        </span>
                                    </button>
                                </div>
                            </form>
                        )}
                    </div>

                </div>
            </div>
        </section>
    );
}
