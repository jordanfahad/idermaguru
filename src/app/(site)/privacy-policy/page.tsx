import { PrivacyBackLink } from "@/components/privacy-back-link";

import { privacySections } from "@/content/privacy";

export default async function PrivacyPolicyPage({ params }: {
  params: Promise<{ lang?: string; context?: string }>;
}) {
  const { lang, context } = await params;
  const isAr = lang === "ar";
  const inApp = context?.startsWith("app-") ?? false;
  const language = isAr ? "ar" : "en";
  const backUrl = inApp
    ? `/live-consultation-1?src=cicabelle-app&lang=${language}&country=${context!.slice(4)}`
    : "/";
  return (
    <main className="plain-page content-page">
      <header>
        <p className="eyebrow">{isAr ? "الخصوصية" : "Privacy"}</p>
        <h1>{isAr ? "سياسة الخصوصية" : "Privacy policy"}</h1>
        <p className="lead">
          {isAr
            ? "كيف يتعامل AI Derma Guru مع معلوماتك. هذه الصفحة متاحة بالعربية والإنجليزية."
            : "How AI Derma Guru handles your information. This page is in English and Arabic."}
        </p>
        <PrivacyBackLink href={backUrl}>
          {inApp ? (isAr ? "رجوع" : "Back") : (isAr ? "العودة للرئيسية" : "Back home")}
        </PrivacyBackLink>
      </header>
      <section className="legal-grid">
        {privacySections.map((section) => (
          <article className="content-card" key={section.title}>
            <h2 lang={language} dir={isAr ? "rtl" : "ltr"}>{isAr ? section.arTitle : section.title}</h2>
            <p lang={language} dir={isAr ? "rtl" : "ltr"}>{isAr ? section.arBody : section.body}{section.link ? <> <>{inApp ? <span>{isAr ? section.link.ar : section.link.en}</span> : <a style={{ textDecoration: "underline", textUnderlineOffset: "3px" }} href={section.link.href}>{isAr ? section.link.ar : section.link.en}</a>}</></> : null}</p>
            <hr />
            <h2 lang={isAr ? "en" : "ar"} dir={isAr ? "ltr" : "rtl"}>{isAr ? section.title : section.arTitle}</h2>
            <p lang={isAr ? "en" : "ar"} dir={isAr ? "ltr" : "rtl"}>{isAr ? section.body : section.arBody}{section.link ? <> <>{inApp ? <span>{isAr ? section.link.en : section.link.ar}</span> : <a style={{ textDecoration: "underline", textUnderlineOffset: "3px" }} href={section.link.href}>{isAr ? section.link.en : section.link.ar}</a>}</></> : null}</p>
          </article>
        ))}
      </section>
    </main>
  );
}
