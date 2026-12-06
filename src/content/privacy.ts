type PrivacySection = {
  title: string;
  body: string;
  arTitle: string;
  arBody: string;
  link?: { href: string; en: string; ar: string };
};

export const privacySections: PrivacySection[] = [
  {
    title: "What we collect",
    body: "The skin advice chat processes your messages and any photo you choose to add to offer guidance. Your chat consent choice and saved product list are stored on your device. The web questionnaire and store widgets also use anonymous session details, answers, recommendations, product interactions and order events.",
    arTitle: "ما الذي نجمعه",
    arBody: "تستخدم دردشة نصائح البشرة رسائلك وأي صورة تختار إضافتها لتقديم الإرشاد. يُحفظ خيار موافقتك على الدردشة وقائمة منتجاتك المفضلة على جهازك. ويستخدم الاستبيان على الموقع وأدوات المستشار في المتاجر أيضاً بيانات جلسات مجهولة الهوية وإجاباتك والتوصيات وتفاعلاتك مع المنتجات وبيانات الطلبات.",
  },
  {
    title: "AI processing by OpenAI",
    body: "The skin advice chat asks for permission before sending your messages or an optional skin photo to OpenAI for guidance. In that chat, nothing is sent to the AI until you agree. You can use the store without opening the chat. The homepage advisor, embedded advisor, web questionnaire and store widgets also send your messages or answers to OpenAI, including for a safety check before showing products, without a separate consent step. OpenAI does not use this content for model training by default.",
    arTitle: "المعالجة بالذكاء الاصطناعي عبر OpenAI",
    arBody: "تطلب دردشة نصائح البشرة إذنك قبل إرسال رسائلك أو صورة لبشرتك تختار إضافتها إلى OpenAI لتقديم الإرشاد. في هذه الدردشة، لا نرسل شيئاً إلى الذكاء الاصطناعي قبل موافقتك. ويمكنك التسوق دون فتح الدردشة. يرسل مستشار الصفحة الرئيسية والمستشار المضمّن والاستبيان على الموقع وأدوات المستشار في المتاجر أيضاً رسائلك أو إجاباتك إلى OpenAI، بما في ذلك فحص السلامة قبل عرض المنتجات، دون خطوة موافقة منفصلة. لا تستخدم OpenAI هذا المحتوى لتدريب النماذج افتراضياً.",
  },
  {
    title: "How photos are handled",
    body: "Adding a photo is optional and requires your permission. If you add one, it is sent on its own to OpenAI so the advisor can describe what is visible on your skin. We do not save the photo on our servers or use it to diagnose a condition.",
    arTitle: "كيف نتعامل مع الصور",
    arBody: "إضافة صورة أمر اختياري ويتطلب موافقتك. وإذا أضفتها، نرسلها وحدها إلى OpenAI ليصف المستشار ما يظهر على بشرتك. لا نحفظ الصورة على خوادمنا ولا نستخدمها لتشخيص أي حالة.",
  },
  {
    title: "Voice processing",
    body: "In the skin advice chat, on iPhones and iPads that support recording, voice recordings go to OpenAI to turn speech into text. Other browsers use their own speech recognition service, which may process audio remotely, such as Google's service in Chrome. The resulting text goes to OpenAI for guidance. Spoken replies use OpenAI or your browser's speech service. The web questionnaire microphone uses your browser's speech recognition service.",
    arTitle: "كيف نعالج الصوت",
    arBody: "في دردشة نصائح البشرة، نرسل التسجيل الصوتي على أجهزة iPhone وiPad التي تدعم التسجيل إلى OpenAI لتحويله إلى نص. أما المتصفحات الأخرى فتستخدم خدمة التعرّف على الكلام الخاصة بها، وقد تعالج الصوت على خوادم خارج جهازك، مثل خدمة Google في Chrome. ثم نرسل النص إلى OpenAI لتقديم الإرشاد. ولتشغيل الردود صوتياً، نستخدم OpenAI أو خدمة النطق في متصفحك. أما ميكروفون الاستبيان على الموقع فيستخدم خدمة التعرّف على الكلام في متصفحك.",
  },
  {
    title: "Store product information",
    body: "Product prices load from the store's Shopify platform, and images load from its image delivery network (CDN).",
    arTitle: "معلومات منتجات المتجر",
    arBody: "تُحمّل أسعار المنتجات من منصة Shopify الخاصة بالمتجر، والصور من شبكة توصيل الصور التابعة لها.",
  },
  {
    title: "Merchant analytics",
    body: "Stores that use AI Derma Guru can see overall numbers such as sessions, recommendations, product clicks, orders and the revenue they led to.",
    arTitle: "تحليلات المتجر",
    arBody: "يمكن للمتاجر التي تستخدم AI Derma Guru رؤية أرقام إجمالية مثل عدد الجلسات والتوصيات والنقرات على المنتجات والطلبات والإيرادات الناتجة عنها.",
  },
  {
    title: "What we keep",
    body: "We do not save chat conversations, microphone recordings or photos in our database. Public skin advice summaries are disabled by default. The web questionnaire and store widgets can save session details, recommendations and product and order activity. Those records have no automatic expiry, and there is currently no option on the page to erase or export them.",
    arTitle: "البيانات التي نحتفظ بها",
    arBody: "لا نحفظ محادثات الدردشة أو تسجيلات الميكروفون أو الصور في قاعدة بياناتنا. ونشر ملخصات نصائح البشرة للعامة معطّل افتراضياً. قد يحفظ الاستبيان على الموقع وأدوات المستشار في المتاجر بيانات الجلسات والتوصيات والتفاعل مع المنتجات والطلبات. لا تُحذف هذه السجلات تلقائياً بعد مدة محددة، ولا يتوفر حالياً خيار في الصفحة لمسحها أو تصديرها.",
  },
  {
    title: "OpenAI retention",
    body: "OpenAI normally keeps safety logs for content sent through this service for up to 30 days, with legal and safety exceptions. Transcription audio is not retained. Other temporary storage and image review exceptions are described in OpenAI's data controls.",
    arTitle: "مدة احتفاظ OpenAI بالبيانات",
    arBody: "تحتفظ OpenAI عادةً بسجلات أمان المحتوى المرسل عبر هذه الخدمة لمدة تصل إلى 30 يوماً، مع استثناءات قانونية وأمنية. ولا تحتفظ بالصوت المرسل لتحويله إلى نص. توضح ضوابط بيانات OpenAI حالات التخزين المؤقت الأخرى والاستثناءات المتعلقة بمراجعة الصور.",
    link: { href: "https://developers.openai.com/api/docs/guides/your-data", en: "OpenAI data controls", ar: "ضوابط بيانات OpenAI" },
  },
  {
    title: "Your device and consent",
    body: "To withdraw chat consent, use 'Stop using AI chat on this device' below the chat. To reset saved products too, clear this site's data in your browser or app settings, where available. The question you arrived with is kept in this tab's history and temporary storage so a visit to the privacy page does not lose it or send it twice. The web questionnaire also keeps recent searches on your device.",
    arTitle: "بيانات جهازك وخيار الموافقة",
    arBody: "لسحب موافقتك، استخدم خيار «إيقاف دردشة الذكاء الاصطناعي على هذا الجهاز» أسفل الدردشة. ولإعادة ضبط المنتجات المحفوظة أيضاً، امسح بيانات هذا الموقع من إعدادات المتصفح أو التطبيق إذا توفر هذا الخيار. نحتفظ بالسؤال الذي بدأت به في سجل التبويب وتخزينه المؤقت حتى لا يضيع أو يُرسل مرتين عند زيارة صفحة الخصوصية. ويحفظ الاستبيان على الموقع عمليات البحث الأخيرة على جهازك أيضاً.",
  },
  {
    title: "Privacy questions and deletion requests",
    body: "For privacy questions or to request deletion of stored records, contact the Derma Guru team at hello@idermaguru.com.",
    arTitle: "أسئلة الخصوصية وطلبات الحذف",
    arBody: "للأسئلة المتعلقة بالخصوصية أو لطلب حذف السجلات المحفوظة، تواصل مع فريق Derma Guru على hello@idermaguru.com.",
    link: { href: "mailto:hello@idermaguru.com", en: "Contact the team", ar: "تواصل مع الفريق" },
  },
];
