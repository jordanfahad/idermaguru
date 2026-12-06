import { normaliseArabicText, normaliseTranscript, type AgentLang } from "./text";

/**
 * Who the advice is actually for, and how old they are.
 *
 * From a live session:
 *
 *   You      My neighbor's daughter has dandruff
 *   Advisor  Got it. One safety check — a few ingredients aren't advised in
 *            pregnancy or breastfeeding. Does either apply to you?
 *   You      She's four years old
 *   Advisor  That one's outside my world, I'm afraid.
 *
 * Two failures in four lines. It asked a shopper whether *they* were pregnant
 * about a product for somebody else's child, and then a stated age of four was
 * classified as a tangent and thrown away.
 *
 * The safety triage has always had an under-18 rule. Nothing ever populated
 * `ageRange` from a conversation, so it could not fire — a four-year-old could
 * be handed a salicylic acid routine.
 */

const RELATION =
  "(?:son|daughter|kid|child|baby|boy|girl|mum|mother|dad|father|wife|husband|partner|friend|sister|brother|niece|nephew|grandmother|grandfather|grandma|grandad|granddaughter|grandson|cousin|colleague|neighbou?r)";

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20,
};

const WORD_NUMBER = Object.keys(NUMBER_WORDS).join("|");

/**
 * Age is only read where the sentence is plainly about an age. A bare number is
 * never enough — "a simple glow routine under AED 200" and "I use it 3 times a
 * week" are not ages.
 */
const AGE_PATTERNS: RegExp[] = [
  new RegExp(`\\b(\\d{1,2}|${WORD_NUMBER})[\\s-]*(?:years?|yrs?|yo)[\\s-]*old\\b`),
  new RegExp(`\\ba\\s+(\\d{1,2}|${WORD_NUMBER})[\\s-]*(?:years?|yr)[\\s-]*old\\b`),
  new RegExp(`\\b(?:aged?|age(?:\\s+is)?)\\s+(\\d{1,2}|${WORD_NUMBER})\\b`),
  new RegExp(`\\b(?:she|he|they|i|we)(?:'s|'re|'m| is| are| am)\\s+(\\d{1,2}|${WORD_NUMBER})\\b(?!\\s*(?:times|weeks?|months?|days?|hours?|minutes?|percent|%|aed|usd|eur))`),
  new RegExp(`\\b(?:turning|turns|just turned)\\s+(\\d{1,2}|${WORD_NUMBER})\\b`),
  // "my son is 7" — a named subject rather than a pronoun. Tied to the relation
  // list so "my routine is 4 steps" cannot be read as somebody aged four.
  new RegExp(`\\bmy\\s+(?:\\w+'?s?\\s+)?${RELATION}\\s+(?:is|just turned|turns|turned)\\s+(\\d{1,2}|${WORD_NUMBER})\\b`),
];

/** Words that name a young child without naming a number. */
const VERY_YOUNG = /\b(?:newborn|new born|infant|toddler|my baby|a baby|the baby|nursery|preschool|kindergarten)\b/;

const AR_NUMBER_WORDS: Record<string, number> = {
  واحد: 1, واحده: 1, اثنين: 2, اثنتين: 2, اثنان: 2, ثلاث: 3, ثلاثه: 3,
  اربع: 4, اربعه: 4, خمس: 5, خمسه: 5, ست: 6, سته: 6, سبع: 7, سبعه: 7,
  ثمان: 8, ثمانيه: 8, تسع: 9, تسعه: 9, عشر: 10, عشره: 10,
};
const AR_CHILD = /(?<!\p{L})(?:طفل(?:ي|تي|ه)?|ابني|بنتي|ولدي|رضيع(?:ي|ه)?)(?!\p{L})/u;
const MATERNAL = /\b(?:breast ?feed(?:ing)?|nursing|nurse(?= my (?:baby|newborn|child))|expecting|pregnant|postpartum)\b|مرضع|ارضع|رضاعه|حامل|حبلي|نفاس/u;
export function readsSelfCorrection(input: string): boolean {
  const text = normaliseArabicText(normaliseTranscript(input));
  return /\b(?:for me|for myself|i['’]?m the (?:mum|mom|mother))\b[^.!?]{0,50}\b(?:not for (?:the |my )?baby|not (?:the |my )?baby)\b|\b(?:serum|moisturi[sz]er|cream) is for me\b|(?:لي انا|لنفسي)[^.!?؟]{0,40}(?:مو|ليس|مش)[^.!?؟]{0,20}(?:طفل|رضيع)/u.test(text);
}
function maternalAnswer(text: string): boolean {
  // "I'm breastfeeding my baby" is about the parent. An explicit complaint
  // about the child still wins when both are mentioned in the same sentence.
  return MATERNAL.test(text) && !/\b(?:baby|son|daughter|child)\s+(?:has|is suffering)\b|(?:طفلي|ابني|بنتي|ولدي|رضيع)\s+(?:عنده|عندها|يعاني|تعاني)/u.test(text);
}

function adultInjury(text: string): boolean {
  return /\bmy\s+(?:wrist|arm|hand|face|skin|leg|foot|eye)\b/.test(text)
    && /\b(?:toddler|baby|child)\b[^.!?]{0,45}\b(?:pulled|pushed|spilled|knocked|scratched|bit|hit)\b/.test(text);
}

/**
 * The person's age in years, or undefined when the sentence does not state one.
 */
export function readsAge(input: string): number | undefined {
  const text = normaliseArabicText(normaliseTranscript(input));
  if (!text || maternalAnswer(text) || readsSelfCorrection(text) || adultInjury(text)) return undefined;

  const smallAge = text.match(new RegExp(`\\b(\\d{1,3}|${WORD_NUMBER})\\s*(months?|weeks?)\\s*(?:old|of age)\\b`)) ??
    text.match(new RegExp(`\\b(?:my\\s+)?${RELATION}\\s+(?:is|aged)\\s+(\\d{1,3}|${WORD_NUMBER})\\s+(months?|weeks?)\\b`));
  if (smallAge) {
    const count = NUMBER_WORDS[smallAge[1]] ?? Number(smallAge[1]);
    return count / (smallAge[2].startsWith("week") ? 52 : 12);
  }
  const arabicAge = text.match(new RegExp(`(?:عمر(?:ه|ها|ي)?\\s+|(?<![\\p{L}\\p{N}])(?:[لب]?(?:بنتي|ابني|ولدي|طفلي)\\s+)?(?<!من\\s)(?<!لمده\\s))(\\d{1,2}|${Object.keys(AR_NUMBER_WORDS).join("|")})\\s*(سنوات|سنين|سنه|شهور|اشهر|شهر|اسابيع|اسبوع)(?!\\p{L})`, "u"));
  if (arabicAge) {
    const count = AR_NUMBER_WORDS[arabicAge[1]] ?? Number(arabicAge[1]);
    const unit = arabicAge[2];
    return count / (/اسبوع|اسابيع/.test(unit) ? 52 : /شهر|شهور|اشهر/.test(unit) ? 12 : 1);
  }
  if (/(?:عمر(?:ه|ها|ي)?\s+)(?:سنتين|عامين)/u.test(text)) return 2;
  if (/(?:عمر(?:ه|ها|ي)?\s+)(?:سنه|عام)(?!\p{L})/u.test(text)) return 1;

  for (const pattern of AGE_PATTERNS) {
    const match = pattern.exec(text);
    const raw = match?.[1];
    if (!raw) continue;
    const value = /^\d+$/.test(raw) ? Number(raw) : NUMBER_WORDS[raw];
    if (Number.isFinite(value) && value > 0 && value <= 120) return value;
  }

  // "my baby has cradle cap" states an age well enough for the only decision
  // that turns on it.
  if (VERY_YOUNG.test(text.replace(/\bbaby (?:hair|hairs|soft|smooth)\b/g, "")) || /رضيع|مولود/u.test(text)) return 0;
  if (AR_CHILD.test(text) || /[لب]?(?:بنتي|ابني|ولدي|طفلي).*?(?:الروضه|الحضانه)/u.test(text)) return 2;
  return undefined;
}

/**
 * Is the shopper asking on somebody else's behalf?
 *
 * Matters because every question this advisor asks is written in the second
 * person. "Does either apply to you?" is the wrong question when the person
 * using the product is a four-year-old down the road.
 */
const THIRD_PARTY = new RegExp(
  `\\bmy\\s+(?:\\w+'?s?\\s+)?${RELATION}\\b|\\bfor\\s+(?:my|her|his|their)\\s+(?:\\w+'?s?\\s+)?${RELATION}\\b|\\bfor\\s+(?:a|my)\\s+friend\\b`,
);

export function readsThirdParty(input: string): boolean {
  const text = normaliseArabicText(normaliseTranscript(input));
  return !maternalAnswer(text) && !readsSelfCorrection(text) && !adultInjury(text) && (THIRD_PARTY.test(text) || AR_CHILD.test(text) ||
    new RegExp(`\\bmy\\s+(?:\\d+|${WORD_NUMBER})\\s+(?:month|week|year)s?\\s+old\\s+${RELATION}\\b`).test(text));
}

/**
 * The age below which this advisor stops and sends them to a person.
 *
 * Set to 10 by the owner. Above it the ordinary flow runs, so a teenager with
 * acne — one of the most common shoppers there is — gets helped rather than
 * turned away. Below it the products simply are not formulated or tested for
 * that skin, and no amount of careful questioning changes that.
 *
 * Configurable per deployment, because the right line is a legal and
 * commercial judgement that differs by market rather than a fact about skin.
 */
export const MIN_ADVICE_AGE = (() => {
  const configured = Number(process.env.ADVISOR_MIN_AGE);
  return Number.isInteger(configured) && configured >= 0 && configured <= 25 ? configured : 10;
})();

export function isChild(age: number | undefined): boolean {
  return age !== undefined && age < MIN_ADVICE_AGE;
}

export function childCopy(age: number, lang: AgentLang, _forSomeoneElse: boolean): string {
  if (age < 1) return lang === "ar"
    ? "بشرة الرضيع تحتاج عناية تناسب العمر. يُرجى سؤال طبيب الأطفال أو الصيدلي عن العناية المناسبة، لذلك لن أقترح منتجات هنا."
    : "A baby's skin needs care suited to their age. Please ask a pediatrician or pharmacist for suitable guidance. I won't suggest products here.";
  return lang === "ar"
    ? `بشرة الأطفال في عمر ${age} تحتاج عناية تناسب العمر. يُرجى سؤال طبيب الأطفال أو الصيدلي عن المنتجات المناسبة. لن أقترح منتجات هنا.`
    : `Children's skin at age ${age} needs care suited to their age. Please ask their doctor or pharmacist about suitable products. I won't suggest products here.`;
}
