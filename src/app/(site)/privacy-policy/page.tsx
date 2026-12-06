import { PrivacyBackLink } from "@/components/privacy-back-link";

const privacySections = [
  {
    title: "What we collect",
    body:
      "AI Derma Guru uses anonymous sessions, your answers to the advisor's questions, consent records, product interactions, and conversion events needed to provide recommendations and measure attribution. Image upload is optional and requires explicit consent.",
    arTitle: "ما الذي نجمعه",
    arBody:
      "يستخدم AI Derma Guru جلسات مجهولة، وإجاباتك على أسئلة المستشار، وسجلات الموافقة، وتفاعلات المنتجات، وأحداث التحويل اللازمة لتقديم التوصيات وقياس الأداء. رفع الصورة اختياري ويتطلب موافقة صريحة.",
  },
  {
    title: "AI processing by OpenAI",
    body:
      "The skin advisor is powered by OpenAI. Before you start, we ask for your permission to send what you type, what you say (your voice is transcribed into text) and any skin photo you choose to add to OpenAI, which processes it to generate your guidance. Under OpenAI's API terms this data is not used to train their models. Nothing is sent until you agree, and you can keep using the store without the advisor.",
    arTitle: "المعالجة بالذكاء الاصطناعي عبر OpenAI",
    arBody:
      "يعمل مستشار البشرة بتقنية OpenAI. قبل البدء نطلب إذنك لإرسال ما تكتبه وما تقوله (يُحوَّل صوتك إلى نص) وأي صورة لبشرتك تختار إضافتها إلى OpenAI لمعالجتها وتقديم الإرشاد لك. وفق شروط واجهة OpenAI البرمجية لا تُستخدم هذه البيانات لتدريب نماذجها. لا يُرسل أي شيء قبل موافقتك، ويمكنك متابعة التسوق دون استخدام المستشار.",
  },
  {
    title: "How photos are handled",
    body:
      "Adding a photo is optional. If you add one, it is sent to OpenAI with your messages so the advisor can describe what is visible on your skin. We don't save it, it is not used to diagnose anything, and it is not used to train AI models.",
    arTitle: "كيف نتعامل مع الصور",
    arBody:
      "إضافة صورة أمر اختياري. إذا أضفتها تُرسَل إلى OpenAI مع رسائلك ليصف المستشار ما يظهر على بشرتك. لا نحفظها، ولا تُستخدم لأي تشخيص، ولا لتدريب نماذج الذكاء الاصطناعي.",
  },
  {
    title: "Merchant analytics",
    body:
      "Stores that use AI Derma Guru can see overall numbers such as sessions, recommendations, product clicks, orders and the revenue they led to.",
    arTitle: "تحليلات المتجر",
    arBody:
      "يمكن للمتاجر التي تستخدم AI Derma Guru رؤية أرقام إجمالية مثل عدد الجلسات والتوصيات والنقرات على المنتجات والطلبات والإيرادات الناتجة عنها.",
  },
];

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
            ? "كيف يتعامل AI Derma Guru مع معلوماتك، بالعربية والإنجليزية."
            : "How AI Derma Guru handles your information, in English and Arabic."}
        </p>
        <PrivacyBackLink href={backUrl}>
          {inApp ? (isAr ? "رجوع" : "Back") : (isAr ? "العودة للرئيسية" : "Back home")}
        </PrivacyBackLink>
      </header>
      <section className="legal-grid">
        {privacySections.map((section) => (
          <article className="content-card" key={section.title}>
            <h2 lang={language} dir={isAr ? "rtl" : "ltr"}>{isAr ? section.arTitle : section.title}</h2>
            <p lang={language} dir={isAr ? "rtl" : "ltr"}>{isAr ? section.arBody : section.body}</p>
            <hr />
            <h2 lang={isAr ? "en" : "ar"} dir={isAr ? "ltr" : "rtl"}>{isAr ? section.title : section.arTitle}</h2>
            <p lang={isAr ? "en" : "ar"} dir={isAr ? "ltr" : "rtl"}>{isAr ? section.body : section.arBody}</p>
          </article>
        ))}
      </section>
    </main>
  );
}
