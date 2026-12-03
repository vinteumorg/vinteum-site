"use client";

import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/contexts/LanguageContext";
import { buildCommentsUrl, getCommentsFrameHeight } from "@/lib/ghost/comments";
import { readSignupAttribution, type SignupAttribution } from "@/lib/newsletter/signup-attribution";

/** Ghost owns membership, cookies, comments and moderation inside its own frontend. */
export function BlogComments({ origin, slug }: { origin: string; slug: string }) {
    const { t } = useLanguage();
    const frame = useRef<HTMLIFrameElement>(null);
    const [opened, setOpened] = useState(false);
    const [attempt, setAttempt] = useState(0);
    const [state, setState] = useState<"loading" | "ready" | "error">("loading");
    const [height, setHeight] = useState(480);
    const [attribution, setAttribution] = useState<SignupAttribution | null>(null);
    const src = buildCommentsUrl(origin, slug, attribution ?? undefined);

    useEffect(() => {
        if (!opened || !src) return;
        let connected = false;
        const timeout = window.setTimeout(() => setState("error"), 20000);
        const receive = (event: MessageEvent) => {
            if (event.origin !== origin || event.source !== frame.current?.contentWindow) return;
            if (!event.data || typeof event.data !== "object") return;
            if (event.data.type === "vinteum:comments:ready") {
                connected = true;
                window.clearTimeout(timeout);
                setState("ready");
            } else if (event.data.type === "vinteum:comments:error") {
                window.clearTimeout(timeout);
                setState("error");
            }
            const nextHeight = getCommentsFrameHeight(event.data);
            if (connected && nextHeight !== null) setHeight(nextHeight);
        };
        window.addEventListener("message", receive);
        return () => {
            window.clearTimeout(timeout);
            window.removeEventListener("message", receive);
        };
    }, [opened, origin, src, attempt]);

    if (!src) return null;

    return (
        <section id="ghost-comments" aria-labelledby="blog-comments-title" className="scroll-mt-24 border-t border-primary/20 pt-9">
            <h2 id="blog-comments-title" className="font-rethink-sans text-2xl text-foreground">{t("blog.comments.title")}</h2>
            <p className="mt-3 max-w-xl font-poppins text-sm leading-relaxed text-foreground/70">{t("blog.comments.description")}</p>
            {!opened ? (
                <button type="button" className="mt-5 min-h-11 rounded-lg bg-primary px-5 py-3 font-poppins text-sm text-btn-primary-text hover:bg-primary-hover" onClick={() => {
                    setAttribution(readSignupAttribution("comments"));
                    setOpened(true);
                }}>
                    {t("blog.comments.load")}
                </button>
            ) : (
                <div className="mt-5" aria-busy={state === "loading"}>
                    <p role="status" className="mb-3 font-poppins text-sm text-foreground/70">
                        {state === "loading" ? t("blog.comments.loading") : state === "error" ? t("blog.comments.error") : t("blog.comments.ready")}
                    </p>
                    {state === "error" && (
                        <button type="button" className="mb-4 min-h-11 rounded-lg border border-primary/30 px-4 py-2 font-poppins text-sm text-primary" onClick={() => {
                            setState("loading");
                            setAttempt(value => value + 1);
                        }}>{t("blog.comments.retry")}</button>
                    )}
                    <iframe
                        key={`${slug}:${attempt}`}
                        ref={frame}
                        src={src}
                        title={t("blog.comments.frameTitle")}
                        referrerPolicy="no-referrer"
                        sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox"
                        className="w-full rounded-xl border-0 bg-background"
                        style={{ height, display: state === "error" ? "none" : "block" }}
                        onError={() => setState("error")}
                    />
                    <a className="mt-3 inline-flex min-h-11 items-center font-space-mono text-xs text-primary underline underline-offset-4" href={src} target="_blank" rel="noopener noreferrer">{t("blog.comments.openExternal")} ↗</a>
                </div>
            )}
            <p className="mt-4 font-poppins text-xs leading-relaxed text-foreground/50">{t("blog.comments.privacy")}</p>
        </section>
    );
}
