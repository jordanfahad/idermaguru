"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import Link from "next/link";
import { privacySections } from "@/content/privacy";
import { ChevronDown, ShieldCheck } from "lucide-react";
import type { LiveConsultationProduct, LiveConsultationVendor } from "@/data/live-consultations";
import { LiveConsultationSearch } from "./live-consultation-search";
import { VoiceAgent } from "./voice-agent";
import type { CicabelleMarket } from "@/lib/cicabelle-market";
import { readConsultationVisit, rememberConsultationReturn, saveConsultationVisit, type ConsultationVisit } from "@/lib/consultation-navigation";
import "./concierge-consultation.css";

const AI_CONSENT_KEY = "dg_ai_consent_v1";
const MARKET_FLAGS: Record<CicabelleMarket, string> = { AE: "🇦🇪", SA: "🇸🇦", KW: "🇰🇼" };

/**
 * The shopper-facing consultation: the voice/chat concierge is the product, and
 * the original form-driven widget stays available underneath for anyone who
 * prefers filling in fields (or whose browser blocks the microphone).
 */
export function ConciergeConsultation({
  curatedProducts,
  vendorShares,
  inApp = false,
  initialLang = "en",
  market = "AE",
  initialQuestion,
  snapshotsEnabled = false,
}: {
  curatedProducts: LiveConsultationProduct[];
  vendorShares: LiveConsultationVendor[];
  inApp?: boolean;
  initialLang?: "en" | "ar";
  /** Cicabelle's Saudi/Kuwait store: local prices and links, nothing that cannot ship there. */
  market?: CicabelleMarket;
  initialQuestion?: string;
  snapshotsEnabled?: boolean;
}) {
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const privacyDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { if (privacyOpen) privacyDialog.current?.showModal(); else privacyDialog.current?.close(); }, [privacyOpen]);
  const openPrivacy = (event: React.MouseEvent<HTMLAnchorElement>) => {
    rememberConsultationReturn();
    if (inApp) { event.preventDefault(); setPrivacyOpen(true); }
  };
  const [showForm, setShowForm] = useState(false);
  const [visit, setVisit] = useState<ConsultationVisit>();
  useEffect(() => {
    setVisit(readConsultationVisit(initialQuestion));
    rememberConsultationReturn();
    window.addEventListener("pagehide", rememberConsultationReturn);
    return () => window.removeEventListener("pagehide", rememberConsultationReturn);
  }, [initialQuestion]);
  /*
   * Whether this page is sitting inside somebody else's.
   *
   * It is ours, and on idermaguru.com the header below is exactly right: our
   * name, linked to our homepage, next to "Add to your store". A merchant
   * framed it in their storefront, so a Cicabelle shopper opening the advisor
   * was shown a link out to our site and an advert selling our product to
   * them, on the shop they came to buy from.
   *
   * Decided after mount, never during render: the server has no window, and
   * branching on it in the markup would hand React two different trees.
   * Reading window.top across origins can throw, and a throw IS the framed
   * answer.
   */
  /*
   * The Cicabelle iOS app shows this page in a WebView (src=cicabelle-app), which
   * is the same situation as a merchant's frame: their shoppers, their app. It
   * also matters for App Review, where a link to buy our subscription from
   * inside someone's iPhone app reads as an outside purchase (guideline 3.1.1).
   */
  const [framed, setFramed] = useState(inApp);
  useEffect(() => {
    try {
      setFramed(window.self !== window.top);
    } catch {
      setFramed(true);
    }
  }, []);
  const [lang, setLang] = useState<"en" | "ar">(initialLang);
  useEffect(() => { setLang(initialLang); }, [initialLang]);
  useEffect(() => {
    const syncLanguage = () => setLang(new URL(window.location.href).searchParams.get("lang") === "ar" ? "ar" : "en");
    window.addEventListener("popstate", syncLanguage);
    window.addEventListener("pageshow", syncLanguage);
    return () => { window.removeEventListener("popstate", syncLanguage); window.removeEventListener("pageshow", syncLanguage); };
  }, []);
  useEffect(() => {
    const root = document.documentElement;
    const originalLang = root.lang;
    const originalDir = root.dir;
    return () => {
      root.lang = originalLang;
      root.dir = originalDir;
    };
  }, []);
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  }, [lang]);
  // Runs after the frame check above, so the app flag always wins.
  useEffect(() => {
    if (inApp) setFramed(true);
  }, [inApp]);
  const isAr = lang === "ar";
  const tr = (en: string, ar: string) => (isAr ? ar : en);
  /*
   * Nothing reaches the AI until the shopper says yes.
   *
   * App Store guideline 5.1.2(i) requires telling people, before it happens,
   * that their personal data goes to a third-party AI, and getting explicit
   * permission. The voice agent and the detailed form are not rendered at all
   * until then, so no microphone prompt and no upload can come first. Read
   * after mount (no window on the server); storage can throw in private
   * browsing or a locked-down WebView, which just means asking again.
   */
  const [aiConsent, setAiConsent] = useState<boolean | null>(null);
  useLayoutEffect(() => {
    try {
      setAiConsent(window.localStorage.getItem(AI_CONSENT_KEY) === "yes");
    } catch {
      setAiConsent(false);
    }
  }, []);
  const giveConsent = () => {
    setAiConsent(true);
    try {
      window.localStorage.setItem(AI_CONSENT_KEY, "yes");
    } catch {
      /* consent still holds for this visit */
    }
  };

  const withdrawConsent = () => {
    try { window.localStorage.removeItem(AI_CONSENT_KEY); } catch { /* end this visit regardless */ }
    setAiConsent(false);
    setShowForm(false);
  };
  const privacyHref = `/privacy-policy?${new URLSearchParams({
    ...(inApp ? { src: "cicabelle-app" } : {}), lang, country: market,
  })}`;

  return (
    <div className={`cc${inApp ? " cc-inapp" : ""}${aiConsent ? " cc-active" : ""}${isAr ? " cc-rtl" : ""}`} dir={isAr ? "rtl" : "ltr"}>
      <dialog ref={privacyDialog} className="cc-privacy-sheet" onClose={() => setPrivacyOpen(false)} aria-labelledby="cc-privacy-title">
        <div className="cc-privacy-heading"><h2 id="cc-privacy-title">{tr("Privacy policy", "سياسة الخصوصية")}</h2>
          <button type="button" autoFocus onClick={() => setPrivacyOpen(false)}>{tr("Close", "إغلاق")}</button></div>
        {privacySections.map(section => <article key={section.title}>
          <h3>{tr(section.title, section.arTitle)}</h3><p>{tr(section.body, section.arBody)}</p>
        </article>)}
      </dialog>
      <header className="cc-bar">
        {/* The identity stays wherever this runs; the link out does not.
            Framed, tapping it would navigate the merchant's panel to our
            homepage and strand the shopper there. */}
        {framed ? (
          <span className="cc-brand">
            <span className="cc-brand-mark">D</span>
            <span>
              DermaGuru
              <small>{tr("AI skin advisor", "مستشار البشرة الذكي")}</small>
            </span>
          </span>
        ) : (
          <Link className="cc-brand" href="/">
            <span className="cc-brand-mark">D</span>
            <span>
              DermaGuru
              <small>{tr("AI skin advisor", "مستشار البشرة الذكي")}</small>
            </span>
          </Link>
        )}
        <div className="cc-bar-right">
          <button type="button" className="cc-lang" onClick={() => {
            const next = isAr ? "en" : "ar";
            setLang(next);
            const url = new URL(window.location.href);
            url.searchParams.set("lang", next);
            window.history.replaceState(window.history.state, "", url);
          }}>
            {isAr ? "EN" : "عربي"}
          </button>
          {/* Selling our product to a merchant's own customers, on the shop
              they came to buy from. Ours to show on our site, nowhere else. */}
          {framed ? null : (
            <Link className="cc-bar-cta" href="/pricing">
              {tr("Add to your store", "أضِفه إلى متجرك")}
            </Link>
          )}
        </div>
      </header>

      <main className="cc-stage">
        <span className="cc-glow cc-glow-1" aria-hidden="true" />
        <span className="cc-glow cc-glow-2" aria-hidden="true" />

        {/* floating trust cards, desktop only */}
        <aside className="cc-float cc-float-tr" aria-hidden="true">
          <ShieldCheck size={13} /> {tr("Cosmetic skincare only", "عناية تجميلية بالبشرة فقط")}
        </aside>
        <aside className="cc-float cc-float-br" aria-hidden="true">
          {MARKET_FLAGS[market]} {tr("Arabic & English", "بالعربية والإنجليزية")}
        </aside>

        <p className="cc-kicker">
          <span className="cc-dot" />
          {tr("Skin advice chat", "دردشة نصائح البشرة")}
        </p>
        <h1 className="cc-title">{tr("What's bothering your skin?", "ما الذي يزعج بشرتك؟")}</h1>
        <p className="cc-lead">
          {tr(
            "Speak or type. The advisor asks a few quick questions about your skin, then builds a routine from products this store actually stocks.",
            "تحدّث أو اكتب. يطرح المستشار بعض الأسئلة السريعة عن بشرتك، ثم يقترح روتيناً من منتجات متوفرة فعلاً في هذا المتجر.",
          )}
        </p>

        {aiConsent ? (visit ? (
          <VoiceAgent initialLang={lang} onLanguageChange={setLang} market={market} initialQuestion={visit.sent ? undefined : visit.question}
            onInitialQuestionSent={() => {
              const next = { ...visit, sent: true };
              saveConsultationVisit(next);
              setVisit(next);
            }} />
        ) : null
        ) : aiConsent === null ? <div className="cc-loading" aria-busy="true" /> : (
          <section className="cc-consent" aria-labelledby="cc-consent-title">
            <h2 id="cc-consent-title">{tr("Before we start", "قبل أن نبدأ")}</h2>
            <p>
              {tr(
                "Messages and optional skin photos go to OpenAI for skincare guidance. Voice becomes text through OpenAI on supported iPhones and iPads, or your browser's speech service elsewhere. The text goes to OpenAI. OpenAI does not train on this content by default. Please avoid private details.",
                "تُرسل الرسائل وصور البشرة الاختيارية إلى OpenAI لإرشادات العناية بالبشرة. يُحوَّل الصوت إلى نص عبر OpenAI على أجهزة iPhone وiPad المدعومة، أو خدمة الكلام في المتصفح على غيرها. يُرسل النص إلى OpenAI، التي لا تستخدم هذا المحتوى للتدريب افتراضياً. يُرجى تجنّب التفاصيل الخاصة.",
              )}
            </p>
            <button type="button" className="cc-consent-yes" onClick={giveConsent}>
              {tr("I agree, let's start", "أوافق، لنبدأ")}
            </button>
            <a className="cc-consent-more" onClick={openPrivacy} href={privacyHref}>
              {tr("How we handle your data", "كيف نتعامل مع بياناتك")}
            </a>
          </section>
        )}

        {aiConsent ? <div className="cc-data-controls">
          <a onClick={openPrivacy} href={privacyHref}>{tr("How we handle your data", "كيف نتعامل مع بياناتك")}</a>
          <button type="button" onClick={withdrawConsent}>{tr("Stop using AI chat on this device", "إيقاف دردشة الذكاء الاصطناعي على هذا الجهاز")}</button>
        </div> : null}
        <p className="cc-disclaimer">
          {tr(
            "Cosmetic, over-the-counter guidance only, not a diagnosis or a substitute for medical care.",
            "إرشاد تجميلي لمنتجات لا تحتاج وصفة طبية فقط، وليس تشخيصاً ولا بديلاً عن الرعاية الطبية.",
          )}
        </p>
      </main>

      {aiConsent && !inApp && market === "AE" ? (
        <section className="cc-alt">
          <button type="button" className="cc-alt-toggle" onClick={() => setShowForm((open) => !open)}>
            <ChevronDown size={16} className={showForm ? "cc-rot" : ""} />
            {showForm
              ? tr("Hide the form", "إخفاء النموذج")
              : tr("Prefer a form? Open the full questionnaire", "تفضّل نموذجاً؟ افتح الاستبيان الكامل")}
          </button>
        </section>
      ) : null}

      {aiConsent && !inApp && market === "AE" && showForm ? (
        <div className="cc-form-host">
          <LiveConsultationSearch curatedProducts={curatedProducts} vendorShares={vendorShares} snapshotsEnabled={snapshotsEnabled} initialLang={lang} />
        </div>
      ) : null}
    </div>
  );
}
