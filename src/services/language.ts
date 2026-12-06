import { withBudget } from "@/services/llm/budget";
import type { LLMProvider } from "@/services/llm/provider";

/**
 * Language handling for the concierge.
 *
 * English and Arabic ship as hand-written copy because they are the core
 * markets and machine phrasing of safety questions is not good enough there.
 * Any other language a shopper speaks is served by translating those same
 * questions at runtime, so the dialogue logic - and every safety rule inside
 * it - stays in one place rather than being forked per locale.
 */
export type LanguageCode = string;

const SCRIPTS: { code: LanguageCode; name: string; match: RegExp }[] = [
  { code: "hi", name: "Hindi", match: /[ऀ-ॿ]/ },
  { code: "bn", name: "Bengali", match: /[ঀ-৿]/ },
  { code: "ml", name: "Malayalam", match: /[\u0d00-\u0d7f]/ },
  { code: "ru", name: "Russian", match: /[Ѐ-ӿ]/ },
  { code: "el", name: "Greek", match: /[Ͱ-Ͽ]/ },
  { code: "he", name: "Hebrew", match: /[֐-׿]/ },
  { code: "th", name: "Thai", match: /[฀-๿]/ },
  { code: "ja", name: "Japanese", match: /[぀-ヿ]/ },
  { code: "ko", name: "Korean", match: /[가-힯]/ },
  { code: "zh", name: "Chinese", match: /[一-鿿]/ },
];

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English", ar: "Arabic", fa: "Persian", ur: "Urdu", fr: "French",
  es: "Spanish", pt: "Portuguese", de: "German", it: "Italian", id: "Indonesian",
  ms: "Malay", tl: "Tagalog", tr: "Turkish",
};
const ARABIC_SCRIPT = /[\u0600-\u06ff]/;
const PERSIAN_STRUCTURE = /(?<!\p{L})(?:پوست(?:م)?|خیلی|شده|است|که|نیست|نیستم|هستم|برای|روی|دارم|ندارم|دارد|می[‌ ]?(?:کنم|کند|شود|خواهم))(?!\p{L})/gu;
const PERSIAN_ANSWER = /^(?:نه|بله|چرب|خشک|هیچی|ندارم|نه[،, ]+باردار نیستم)[.!؟?]*$/u;
const URDU_EVIDENCE = /(?:مجھے|میر[ےی]|چاہیے|ہے|ہیں|نہیں|کیسے)/u;
const SHORT_ANSWER = /^(?:yes|no|nope|none|neither|nothing|oily|dry|combination|normal|sensitive|thanks|thank you|ok|okay|hello|hi|la|la2|mafi|la shukran|no allergies|not pregnant|try again|on my (?:face|hands|arms|neck))[,!.? ]*$/i;
const ENGLISH_MARKERS = /\b(i'm|i've|i|my|me|we|our|you|your|it|this|that|is|are|was|have|has|does|do|can|could|should|would|will|please|how|what|which|why|when|where|need|want|use|help|feels|looks|makes|causes|hurts|irritates|apply|many|email|said|bought|ordered|the|for|with|make|replace|swap|no|not|yes)\b/gi;
function confidentlyEnglish(text: string): boolean {
  return new Set(text.toLowerCase().match(ENGLISH_MARKERS) ?? []).size >= 2;
}

export const RTL_LANGUAGES = new Set(["ar", "ur", "he", "fa"]);

export function isRtl(code: LanguageCode): boolean {
  return RTL_LANGUAGES.has(code.slice(0, 2).toLowerCase());
}

export function languageName(code: LanguageCode): string {
  return LANGUAGE_NAMES[code] ?? SCRIPTS.find(entry => entry.code === code)?.name ?? code;
}

/** Best-effort detection with no model call. Returns "en" when unsure. */
export function detectLanguage(text: string): LanguageCode {
  const clean = languageText(text);
  if (!clean) return "en";
  if (ARABIC_SCRIPT.test(clean)) {
    if (new Set(clean.match(PERSIAN_STRUCTURE) ?? []).size >= 2) return "fa";
    if (URDU_EVIDENCE.test(clean)) return "ur";
    return "ar";
  }
  return SCRIPTS.find(entry => entry.match.test(clean))?.code ?? "en";
}

function languageText(text: string): string {
  return text.replace(/https?:\/\/\S+|www\.\S+/giu, " ")
    .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu, " ")
    .replace(/(?<![\p{L}\p{N}])(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,}(?:\/\S*)?/gu, " ")
    .replace(/[‘’ʼ]/g, "'").trim();
}

/** Clear script/sentence evidence can switch a session; names and slot answers cannot. */
export function conversationLanguage(text: string, previous?: LanguageCode): LanguageCode {
  const clean = languageText(text);
  if (!clean) return previous ?? "en";
  if (previous === "fa" && (PERSIAN_ANSWER.test(clean) || /پوست|صورتم|باردار|خونریزی|کرده|کشیدن/.test(clean))) return "fa";
  if (previous === "ur" && /چکنی|جی|میرا|نہیں|میرے|مجھے/.test(clean)) return "ur";
  const detected = detectLanguage(clean);
  if (detected !== "en") return detected;
  if (confidentlyEnglish(clean)) return "en";
  return previous ?? "en";
}

/** A brand, number or brief Latin answer does not select a new conversation language. */
export function keepsSessionLanguage(text: string): boolean {
  const clean = languageText(text);
  if (!/^[\p{Script=Latin}\p{M}\p{N}\s'’",.!?%()+-]*$/u.test(clean)) return false;
  const words = clean.match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? [];
  return SHORT_ANSWER.test(clean) || words.length <= 1 || (words.length <= 8 && words.every(word => /^[A-Z0-9]/.test(word) || /^(?:de|du|la|le|the|of|and)$/i.test(word)));
}

/** Uncertain Latin prose goes to the translator, which supplies the language too. */
export function needsLanguageRead(text: string, language: LanguageCode): boolean {
  const clean = languageText(text);
  if (!clean || /^[\d\s.,%+-]+$/.test(clean)) return false;
  if (SHORT_ANSWER.test(clean)) return false;
  if (language !== "en" && language !== "ar") return true;
  if (ARABIC_SCRIPT.test(clean) || confidentlyEnglish(clean) || SHORT_ANSWER.test(clean) || /^(?:dry|oily|sensitive|normal|combination) skin[.! ]*$/i.test(clean)) return false;
  // Product names and single ingredient/slot answers keep the session language.
  const words = clean.match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? [];
  if (words.length <= 1 || (words.length <= 8 && words.every(word => /^[A-Z0-9]/.test(word)))) return false;
  return true;
}

const translations = new Map<string, string>();

/**
 * Translates an agent line into the shopper's language.
 *
 * English and Arabic return untouched (they are authored, not translated).
 * Without a model the original is returned rather than a broken approximation,
 * so the shopper still gets a usable - if English - question.
 */
export async function localise(
  text: string,
  code: LanguageCode,
  provider: LLMProvider,
): Promise<string> {
  if (!text.trim() || code === "en" || code === "ar") return text;
  if (provider.id === "mock") return text;

  const key = `${code}:${text}`;
  const cached = translations.get(key);
  if (cached) return cached;

  try {
    const translated = await withBudget(provider.generateAssistantMessage({
      messages: [
        {
          role: "system",
          content:
            `Translate the user's message into ${languageName(code)}. It is spoken aloud by a skincare ` +
            `shopping assistant. Keep it natural, warm and the same length. Preserve any product names ` +
            `and numbers exactly. Use a consistent female advisor voice where grammar requires it; address the shopper neutrally without assuming gender. Reply with the translation only - no quotes, no notes.`,
        },
        { role: "user", content: text },
      ],
      approvedProducts: [],
      safety: { level: "LOW", reasons: [], recommendationAllowed: true },
    }), 4_000, undefined, "localise");

    if (translated === undefined || (provider.lastUsedId ?? provider.id) === "mock") return text;
    const clean = translated.trim();
    // A model that returns something wildly longer has editorialised; keep ours.
    if (!clean || clean.length > text.length * 3) return text;
    translations.set(key, clean);
    return clean;
  } catch {
    return text;
  }
}

/** BCP-47 tag for the browser's speech recogniser. */
export function speechLocale(code: LanguageCode): string {
  const map: Record<string, string> = {
    ar: "ar-AE",
    en: "en-US",
    ur: "ur-PK",
    fa: "fa-IR",
    ml: "ml-IN",
    ms: "ms-MY",
    hi: "hi-IN",
    bn: "bn-BD",
    ru: "ru-RU",
    fr: "fr-FR",
    es: "es-ES",
    pt: "pt-PT",
    de: "de-DE",
    it: "it-IT",
    id: "id-ID",
    tl: "fil-PH",
    tr: "tr-TR",
    zh: "zh-CN",
    ja: "ja-JP",
    ko: "ko-KR",
    th: "th-TH",
    he: "he-IL",
    el: "el-GR",
  };
  return map[code] ?? "en-US";
}
