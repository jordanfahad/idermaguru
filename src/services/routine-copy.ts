import { normaliseAdvisorText } from "./advisor-wording";

export const pregnancyRoutineNote = {
  en: "Check this routine with your doctor or midwife before using it during pregnancy or breastfeeding.",
  ar: "يُرجى مراجعة هذا الروتين مع الطبيب أو القابلة قبل استخدامه أثناء الحمل أو الرضاعة.",
};

const steps: Record<string, string> = {
  cleanser: "غسول", toner: "تونر", treatment: "عناية مركزة", eye: "عناية بمحيط العين",
  moisturizer: "مرطب", sunscreen: "واقي شمس", exfoliant: "مقشر", mask: "ماسك",
  shampoo: "شامبو", conditioner: "بلسم", scalp: "عناية بفروة الرأس", oil: "زيت للشعر",
};
const cautionCopy: Record<string, string> = {
  "Patch test before first use.": "يُرجى اختبار المنتج على مساحة صغيرة قبل أول استخدام.",
  "Patch test on a small area before first use.": "يُرجى اختبار المنتج على مساحة صغيرة قبل أول استخدام.",
  "Stop use if severe irritation occurs.": "يجب إيقاف الاستخدام إذا حدث تهيج شديد.",
  "Introduce one product at a time and pause if irritation develops.": "يُضاف منتج واحد فقط في كل مرة، ويُوقف الاستخدام عند ظهور تهيّج.",
  "Ask a clinician before using while pregnant or breastfeeding.": "تجب مراجعة الطبيب قبل استخدام هذا المنتج أثناء الحمل أو الرضاعة.",
  "Sponsored placement does not change safety filtering.": "الظهور المموّل لا يغيّر فحوصات ملاءمة المنتج.",
  "Follow the label directions.": "يُرجى اتباع تعليمات العبوة.",
  "Start twice a week and build up, since you told me your skin reacts easily.": "يُبدأ مرتين أسبوعياً وتُزاد الوتيرة تدريجياً، لأن البشرة سريعة التهيج حسب ما ذكرت.",
};

export function localCaution(text: string, lang: "en" | "ar"): string {
  if (text === "Because caution signals were detected, introduce one product at a time.") text = "Introduce one product at a time and pause if irritation develops.";
  if (text === "Sponsored placement does not change safety filtering.") return "";
  if (lang === "en") return normaliseAdvisorText(text);
  if (cautionCopy[text]) return cautionCopy[text];
  const conflict = text.match(/^Use this on different nights from (.+?)(?: [\u2014-] |, )/);
  if (conflict) return `يُستخدم هذا المنتج في ليالٍ مختلفة عن ${conflict[1]}، لأن الجمع بين حمض مقشر وريتينويد في الجلسة نفسها قد يسبب لسعاً وتقشراً.`;
  const pair = text.match(/^Use this one in the (morning, after cleansing and before sunscreen|evening), and keep (.+?) for the other end of the day/);
  if (pair) return `يُستخدم هذا المنتج ${pair[1].startsWith("morning") ? "صباحاً بعد الغسول وقبل واقي الشمس" : "مساءً"}، ويُستخدم ${pair[2]} في الوقت الآخر من اليوم لتقليل احتمال اللسع.`;
  if (text === "Use this one in the evening.") return "يُستخدم هذا المنتج مساءً.";
  if (text === "Use this one in the morning, after cleansing and before sunscreen.") return "يُستخدم هذا المنتج صباحاً بعد الغسول وقبل واقي الشمس.";
  // Preserve an unfamiliar warning verbatim rather than silently discarding it.
  return normaliseAdvisorText(text);
}

export function routineCardCopy(product: { step?: string; slot: string; reason: string; expectedResults?: string; cautions?: string[] }, lang: "en" | "ar") {
  const cautions = [...(product.cautions ?? [])].sort((a, b) => Number(/clinician|pregnan|طبيب|حمل/i.test(b)) - Number(/clinician|pregnan|طبيب|حمل/i.test(a)));
  if (lang === "en") return { ...product, cautions: cautions.map(text => localCaution(text, lang)).filter(Boolean) };
  const slot = steps[product.step ?? ""] ?? "عناية بالبشرة";
  const expected = product.expectedResults ?? "";
  const expectedResults = !expected ? "" : /six to eight|six to eight|6 to 8/.test(expected)
    ? "يمكن تقييم النتيجة بعد 6 إلى 8 أسابيع من الاستخدام المنتظم، وقد تختلف من شخص لآخر."
    : /8 to 12/.test(expected) ? "قد يحتاج تحسن مظهر اللون والملمس إلى 8 إلى 12 أسبوعاً من الاستخدام المنتظم."
    : /two to four/.test(expected) ? "قد يقل التقشر والحكة خلال أسبوعين إلى أربعة أسابيع من الغسل المنتظم."
    : product.step === "sunscreen" ? "يساعد على الحماية من الشمس عند استخدامه وفق تعليمات العبوة، حتى دون تغير ظاهر في البشرة."
    : product.step === "cleanser" ? "قد تتحسن الراحة ويقل الشعور بالشد خلال أسبوع أو أسبوعين."
    : product.step === "moisturizer" ? "قد يتحسن الترطيب ويقل الشعور بالشد خلال أيام."
    : "يُفضّل تقييم هذه الخطوة بعد 4 إلى 6 أسابيع من الاستخدام المنتظم، وقد تختلف النتيجة من شخص لآخر.";
  return { slot, reason: product.reason === "In because you asked for it by name." ? "أُضيف هذا المنتج بناءً على طلبك بالاسم." : `هذه خطوة ${slot} في الروتين المقترح بناءً على ما ذكرت.`, expectedResults, cautions: cautions.map(text => localCaution(text, lang)).filter(Boolean) };
}

export function routineUsage(step: string, lang: "en" | "ar") {
  const lines: Record<string, [string, string]> = {
    sunscreen: ["Use every morning as directed on the label and reapply when needed.", "يُستخدم كل صباح حسب تعليمات العبوة، ويُعاد وضعه عند الحاجة."],
    exfoliant: ["Start one night a week, avoid combining with other strong actives, and follow the label directions.", "يُبدأ ليلة واحدة أسبوعياً، مع تجنّب الجمع مع مكونات فعّالة قوية أخرى واتباع تعليمات العبوة."],
    cleanser: ["Use with lukewarm water without scrubbing. Follow the label for frequency.", "يُستخدم مع ماء فاتر دون فرك. تُتّبع تعليمات العبوة لتحديد عدد مرات الاستخدام."],
  };
  return (lines[step] ?? ["Introduce slowly, patch test first, and follow the label for the amount and frequency. I don't have more specific usage instructions for this product.", "يُبدأ تدريجياً مع اختبار مساحة صغيرة أولاً، وتُتّبع تعليمات العبوة للكمية وعدد المرات. لا تتوفر لديّ تعليمات استخدام أدق لهذا المنتج."])[lang === "ar" ? 1 : 0];
}
