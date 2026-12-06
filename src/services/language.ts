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
  { code: "ur", name: "Urdu", match: /ہے|ہیں|کیا|میر[ےی]|مجھے|چہر[ےہ]|چاہیے|کے لیے|نکل|[ٹڈڑںھہۓے]/ },
  { code: "fa", name: "Persian", match: /(?<!\p{L})(?:پوست(?:م)?|خیلی|است|برای|جوش|صورت|صورتم|کرمی|خونریزی|دارم|دارد|دارند|می[‌ ]?(?:کند|کنم|کنند))(?!\p{L})|[گژ]/u },
  { code: "ar", name: "Arabic", match: /[؀-ۿ]/ },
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

/** Distinctive vocabulary avoids English collisions such as per, com and con. */
const LATIN_HINTS: { code: LanguageCode; name: string; match: RegExp }[] = [
  { code: "fr", name: "French", match: /(?<!\p{L})(?:je|j'ai|peau|bonjour|crème|sèche|quelle)(?!\p{L})/giu },
  { code: "es", name: "Spanish", match: /(?<!\p{L})(?:tengo|piel|quiero|manchas|necesito)(?!\p{L})/giu },
  { code: "pt", name: "Portuguese", match: /(?<!\p{L})(?:tenho|minha|pele|olá|melhor|oleosa)(?!\p{L})/giu },
  { code: "de", name: "German", match: /(?<!\p{L})(?:ich|meine|haut|hallo|habe|trockene)(?!\p{L})/giu },
  { code: "it", name: "Italian", match: /(?<!\p{L})(?:pelle|ciao|grassa|brufoli|secca)(?!\p{L})/giu },
  { code: "id", name: "Indonesian", match: /(?<!\p{L})(?:saya|kulit|untuk|dengan|berminyak)(?!\p{L})/giu },
  { code: "ms", name: "Malay", match: /(?<!\p{L})(?:muka|aku|berjerawat)(?!\p{L})/giu },
  { code: "tl", name: "Tagalog", match: /(?<!\p{L})(?:ako|balat|kumusta|para sa|meron|maganda|ano)(?!\p{L})/giu },
  { code: "tr", name: "Turkish", match: /(?<!\p{L})(?:benim|cildim|merhaba|için)(?!\p{L})/giu },
];

export const RTL_LANGUAGES = new Set(["ar", "ur", "he", "fa"]);

export function isRtl(code: LanguageCode): boolean {
  return RTL_LANGUAGES.has(code.slice(0, 2).toLowerCase());
}

export function languageName(code: LanguageCode): string {
  const known = [...SCRIPTS, ...LATIN_HINTS].find((entry) => entry.code === code);
  if (known) return known.name;
  return code === "en" ? "English" : code;
}

/** Best-effort detection with no model call. Returns "en" when unsure. */
export function detectLanguage(text: string): LanguageCode {
  const clean = languageText(text);
  if (!clean) return "en";
  const script = SCRIPTS.find((entry) => entry.match.test(clean));
  if (script) return script.code;
  const latin = latinEvidence(clean);
  return latin?.code ?? "en";
}

function languageText(text: string): string {
  return text.replace(/https?:\/\/\S+|www\.\S+/giu, " ")
    .replace(/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu, " ")
    .replace(/(?<![\p{L}\p{N}])(?:[\p{L}\p{N}-]+\.)+[\p{L}]{2,}(?:\/\S*)?/gu, " ")
    .replace(/[‘’ʼ]/g, "'").trim();
}

function latinEvidence(text: string) {
  return LATIN_HINTS.map(entry => ({ code: entry.code, score: new Set(text.toLowerCase().match(entry.match) ?? []).size }))
    .filter(entry => entry.score > 0).sort((a, b) => b.score - a.score)[0];
}

/** A brand, quantity or brief answer is not a request to change language. */
export function conversationLanguage(text: string, previous?: LanguageCode): LanguageCode {
  if (!previous) return detectLanguage(text);
  const clean = languageText(text);
  const words = clean.match(/[\p{L}\p{N}][\p{L}\p{N}']*/gu) ?? [];
  if (words.length < 3) return previous;
  const detected = detectLanguage(clean);
  if (detected === previous) return previous;
  // Require sentence evidence as well as script. Long product names alone
  // should not change an established conversation's language.
  if (detected === "en") {
    const markers = clean.toLowerCase().match(/\b(i'm|i've|i|my|me|we|our|you|your|it|this|that|is|are|was|have|has|does|do|can|could|should|would|will|please|how|what|which|why|when|where|need|want|use|help|feels|looks|makes|causes|hurts|irritates|apply|many|email|said|bought|ordered)\b/g) ?? [];
    // One marker can be part of a brand: My Clarins, I'm From, IS Clinical.
    if (new Set(markers).size < 2) return previous;
  }
  // Script is stronger evidence than a short marker list. Latin languages
  // need multiple distinctive hints before replacing an established EN/AR turn.
  if ((previous === "en" || previous === "ar") && detected !== "en" &&
    LATIN_HINTS.some(entry => entry.code === detected) && (latinEvidence(clean)?.score ?? 0) < 2) return previous;
  return detected;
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
            `and numbers exactly. Reply with the translation only - no quotes, no notes.`,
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
