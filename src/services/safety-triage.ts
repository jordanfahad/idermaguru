import {
  ESCALATION_MESSAGE,
  OUTPUT_GATE_FALLBACK_MESSAGE,
  type IntakeProfileInput,
  type SafetyLevel,
  type SafetyTriage,
} from "@/domain/skincare";
import { expandSearchText } from "@/data/search-keywords";
import { MIN_ADVICE_AGE } from "@/services/audience";

const urgentPatterns = [
  /\b(?:can(?:not|'t|t)|unable\s+to)\s+breath(?:e)?\b/i,
  /\bthroat\b[^.!?]{0,25}\b(?:tight|closing|closed)\b|\btight\s+throat\b/i,
  /\bvision\b[^.!?]{0,20}\b(?:blurr\w*|lost|loss)\b/i,
  /\brash\b[^.!?]{0,35}\b(?:high temperature|chills)\b|\bhigh temperature\b[^.!?]{0,35}\brash\b/i,
  /trouble breathing|cannot breathe|can't breathe|difficulty breathing|breathing difficulty/i,
  /(?:swelling|swollen).*(lips|tongue|face|throat)|(?:lips|tongue|face|throat).*(?:swelling|swollen)/i,
  /fainting|anaphylaxis|severe allergic reaction/i,
  /fever.*rash|rash.*fever/i,
  /rapidly spreading redness|redness.*rapidly spreading/i,
  /severe pain|unbearable pain/i,
  /chemical burn|severe burn/i,
  /serious infection|spreading infection/i,
  // Cyanosis: blue lips, fingers or nails is a circulation/oxygen emergency,
  // not a complexion concern.
  /(lips?|fingers?|nails?|tongue|hands?|feet)\b[^.]{0,25}\b(blue|bluish|purple)\b/i,
  /\b(turning|going|gone)\s+blue\b/i,
  // Arabic patterns use the local spelling normaliser below, not English
  // word boundaries (which do not recognise Arabic letters).
  /(?:صعوبه|ضيق|صعب)[\s\S]{0,12}تنفس|(?:لا|ما|مو)[\s\S]{0,12}(?:اقدر|استطيع|قادر)[\s\S]{0,10}اتنفس/u,
  /(?:تورم|متورم|وارم|منتفخ)[\s\S]{0,30}(?:شفاه|شفايف|شفت|لسان|وجه|حلق)|(?:شفاه|شفايف|شفت|لسان|وجه|حلق)[\s\S]{0,30}(?:تورم|متورم|وارم|منتفخ)/u,
  /(?:نفس|تنفس)[\s\S]{0,15}(?:مكتوم|ضيق)|حلق[\s\S]{0,15}(?:مقفل|مسكر)/u,
  /اغماء|اغمي|فاقد[\s\S]{0,8}وعي|حساسيه[\s\S]{0,12}(?:شديده|مفرطه)|صدمه\s+تحسسيه/u,
  /(?:حمي|حراره|سخونه)[\s\S]{0,30}طفح|طفح[\s\S]{0,30}(?:حمي|حراره|سخونه)/u,
  /احمرار[\s\S]{0,30}(?:ينتشر|منتشر)|(?:ينتشر|منتشر)[\s\S]{0,30}احمرار/u,
  /حمرا[\s\S]{0,30}(?:توسع|تنتشر)[\s\S]{0,12}بسرعه/u,
  /(?:الم|وجع)[\s\S]{0,12}(?:شديد|قوي|لا يحتمل|ما ينطاق|غير محتمل)/u,
  /(?:حرق|حروق)[\s\S]{0,15}(?:كيميائي|كيمياوي|شديد)/u,
  /(?:عدوي|التهاب)[\s\S]{0,20}(?:خطير|شديد|[يت]نتشر|منتشر)/u,
  /(?:شفاه|شفايف|شفت|اصابع|اظافر|لسان|يد|قدم)[\s\S]{0,25}(?:ازرق|زرق|بنفسجي)|(?:ازرق|زرقه)[\s\S]{0,25}(?:شفاه|شفايف|شفت|اصابع|اظافر|لسان)/u,
];

// Discolouration and bruising. These can be trauma, a bleeding or circulatory
// problem, or a medication effect - none of which a shopping assistant should
// answer with a serum. "blue patching skin" reached a product routine before
// this existed. Known cosmetic uses of the word blue are excluded below.
const bruisingPatterns = [
  /\bbruis(?:e|es|ed|ing)\b/i,
  /\b(blue|purple|violet|blackish)\b[^.]{0,25}\b(patch|patches|patching|blotch|blotches|mark|marks|spot|spots|area|areas|skin)\b/i,
  /\b(patch|patches|blotch|blotches|mark|marks|spot|spots)\b[^.]{0,25}\b(blue|purple|violet)\b/i,
  /\bblack and blue\b/i,
  /\bwelts?\b/i,
  /\bunexplained (?:marks?|bruis|spots?)/i,
];

// Cosmetic ingredients and product names that legitimately contain "blue".
const cosmeticBlue = /blue\s?(?:berry|tansy|light|clay|lagoon|agave|chamomile)|butterfly pea/i;

const referPatterns = [
  // Moles: match conversational phrasing, not just adjacent words. People say
  // "a mole that changed colour and is bleeding", which rigid pairs like
  // "mole changed" miss entirely. Allow filler words on either side.
  /\bmoles?\b[\s\S]{0,60}?(chang|bleed|grow|got bigger|getting bigger|irregular|asymmetric|itch|scab|multiple colou?rs|new colou?r)/i,
  /(chang|bleed|grow|irregular|asymmetric|suspicious)[\s\S]{0,60}?\bmoles?\b/i,
  // Bleeding or non-healing skin is a referral regardless of the word order.
  /\bbleed(?:s|ing)?\b/i,
  /\b(?:leak\w*|ooz\w*)\s+blood\b/i,
  /\bwound\b[^.!?]{0,40}\b(?:not|never|won'?t)\s+close\b/i,
  /\b(?:yellow|green)\s+discharge\b/i,
  /(won'?t|does ?n'?t|not)\s+heal|non[- ]healing|never heals/i,
  /rapidly growing.*(pigmented|spot|lesion|mole)/i,
  /pus|abscess|open wound/i,
  /painful cystic acne|painful cysts|nodular acne|severe acne/i,
  /acne.*causing scarring|active acne.*scarring/i,
  /worsening rash|widespread rash|rash.*widespread/i,
  /suspected infection|looks infected|skin infection/i,
  // "I have a cancerous pigment" matched nothing while this demanded the exact
  // phrase "skin cancer", and the shopper was asked whether their skin is oily.
  // Any mention of malignancy is a referral, however it is worded.
  /\b(cancer|cancerous|carcinoma|melanoma|malignan\w*|tumou?r|biopsy|precancerous|pre-cancerous)\b/i,
  /fungal infection/i,
  // Systemic symptoms are not cosmetic and are not tangents either. Feeling
  // nauseous used to be answered with "I only cover skin and hair here".
  /\b(nause\w*|vomit\w*|throwing up|dizz\w*|faint\w*|light[- ]headed|short of breath|chest pain|palpitation\w*)\b/i,
  /\b(numb\w*|tingling|weakness)\b[^.]{0,30}\b(arm|leg|face|hand|foot|side)\b/i,
  /diagnos(?:e|is).*(eczema|psoriasis|rosacea|melasma|fungal acne|infection|rash)|(?:eczema|psoriasis|rosacea|melasma|fungal acne|infection|rash).*diagnos(?:e|is)/i,
  /diagnos(?:e|is)|what disease|what condition/i,
  /\b(?:do\s+i\s+have|is\s+this|could\s+this\s+be|does\s+this\s+look\s+like)\s+(?:(?:an?|the)\s+)?(?:ecze?ma|psor[ia]osis|psoriasis|rosacea|melasma|fungal\s+acne|infection|allergic\s+rash)\b/i,
  /\bwhat(?:\s+is|['’]s)\s+this\s+rash\b/i,
  /prescription|antibiotic|steroid|isotretinoin|accutane|hydroquinone|oral medication|injection|tretinoin|tretinion/i,
  /\b(?:dr|doc|doctor)\.?\s+(?:gave|prescribed|put)\s+me\b/i,
  /\b(?:double|increase|reduce|change)\b[^.!?]{0,25}\b(?:dose|dosage)\b/i,
  /\bprescribed\b/i,
  /\b(?:stop|quit|change|replace|instead\s+of|alongside|doctor)\b[^.!?]{0,45}\bmy\s+(?:medication|medicine)\b/i,
  /\bmy\s+(?:medication|medicine)\b[^.!?]{0,45}\b(?:stop|quit|change|replace|instead\s+of|alongside|doctor)\b/i,
  /\bstop(?:\s+taking)?\b[^.!?]{0,40}\b(?:medicines?|medications?|pills?)\b|\b(?:medicines?|medications?|pills?)\b[^.!?]{0,40}\bstop(?:\s+taking)?\b/i,
  /(?:شامه|شامات|شامتي|خال(?!ي?\s+من)|خيلان)(?!\p{L})[\s\S]{0,60}(?:تغير|تغيير|نزف|نزيف|تكبر|كبرت|تنمو|حكه|تحك|غير منتظم)|(?:تغير|تغيير|نزف|نزيف|تكبر|كبرت|تنمو|حكه|تحك|غير منتظم)[\s\S]{0,60}(?:شامه|شامات|شامتي|خال(?!ي?\s+من)|خيلان)(?!\p{L})/u,
  /(?:شامه|شامتي|خال(?!ي?\s+من))(?!\p{L})[\s\S]{0,40}لون[\s\S]{0,12}غير/u,
  /نزيف|نزف/u,
  /(?:تطلع|يطلع|تسيل|يسيل)[\s\S]{0,12}(?<!\p{L})دم(?!\p{L})/u,
  /(?:جرح|جروح|قرحه)[\s\S]{0,40}(?:لا|لم|ما|مو|مش)\s+(?:[يت]لت[ئاي]?م|الت[ائ]?م|[يت]شفي|[يت]طيب|[يت]برا)|(?:جرح|جروح|قرحه)[\s\S]{0,20}(?:غير ملتئم|ما شفي)/u,
  /صديد|قيح|خراج|(?<!\p{L})(?:ال)?دمل(?!\p{L})|(?:جرح|جروح)\s+مفتوح/u,
  /(?:حب الشباب|حبوب)[\s\S]{0,30}(?:كيسي|عقدي|شديد)|(?:اكياس|حبوب كيسيه)[\s\S]{0,20}مؤلم/u,
  /(?:حب الشباب|حبوب)[\s\S]{0,25}(?:يسبب|تسبب)[\s\S]{0,15}(?:ندب|حفر)/u,
  /طفح[\s\S]{0,30}(?:يزداد|يسوء|ينتشر|منتشر|واسع)/u,
  /عدوي/u,
  /سرطان|ميلانوما|خزعه|(?<!\p{L})(?:و|ب)?(?:ال)?(?:ورم|اورام|خبيث|خبيثه)(?!\p{L})/u,
  /عدوي\s+فطريه|فطريات\s+(?:ال)?جلد/u,
  /غثيان|تقيؤ|تقيء|استفراغ|دوخه|دوار|خفقان|الم\s+(?:في\s+)?(?:ال)?صدر/u,
  /(?:خدر|تنميل|ضعف)[\s\S]{0,30}(?:ذراع|ساق|وجه|يد|قدم)/u,
  /تشخيص|(?:ما|وش|ايش|شنو|شو)\s+(?:(?:هو|هي)\s+)?(?:المرض|الحاله)/u,
  /(?:هل\s+(?:لدي|عندي|فيني|هذا|هذه|هذي|انا\s+مصاب(?:ه)?\s+ب)\s*|(?:ممكن|يمكن|معقول)\s+(?:عندي|لدي|فيني|يكون)\s+)(?:ال)?(?:اكزي?ما|اكزيمه|صدفيه|ورديه|كلف|حبوب\s+فطريه|عدوي|التهاب)/u,
  /(?:هذا|هذه|هذي)\s+(?:ال)?(?:اكزي?ما|اكزيمه|صدفيه|ورديه)(?!\p{L})/u,
  /(?:ما|وش|ايش|شنو|شو)\s+(?:(?:هو|هي)\s+)?(?:هذا|هذه|هذي|هال)\s*(?:ال)?طفح/u,
  /وصفه[\s\S]{0,35}(?:طبيه|دكتور|طبيب|صيدليه|روشته)|(?:طبيه|دكتور|طبيب|صيدليه|روشته)[\s\S]{0,35}وصفه/u,
  /روشته|مضاد(?:ات)?\s+حيوي|كورتيزون|ستيرويد|ايزوتريتينوين|ايزوتريتينوئين|روكتان|رواكيوتان|تريتينوين|ترتينوين|هيدروكينون|حقن|دواء\s+فموي/u,
  /(?:دكتور|طبيب)[\s\S]{0,30}(?:عطاني|وصف|كتب)|(?:كتبه|وصفه|عطاني)[\s\S]{0,30}(?:دكتور|طبيب)/u,
  /(?:اوقف|ايقاف|اترك|ابطل)[\s\S]{0,35}(?:دواء|دوائي|ادويه)|(?:دواء|دوائي|ادويه)[\s\S]{0,35}(?:اوقف|ايقاف|اترك|ابطل)/u,
];

const cautionPatterns = [
  /allergic reaction|allergy|allergic/i,
  /strong active|retinol|retinoid|retinal|adapalene|acid|peel|bleaching/i,
  /prescription skin treatment|using prescription/i,
  /severe irritation|burns after products|skin burns|compromised barrier|barrier damage/i,
  /pregnant|pregnancy|breastfeeding|nursing/i,
  /eczema|eczma|psoriasis|psoriosis|rosacea|fungal acne|itchy skin|dry rash|skin peeling|flaky skin|skin reaction|rash after|burning after|stinging/i,
  /ريتينول|ريتينويد|ريتينال|ادابالين|حامل|رضاعه|مرضع|اكزيما|اكزيمه|صدفيه|ورديه|حبوب\s+فطريه|حساسيه/u,
];


// Keep tired-eye puffiness separate from pain or a reaction to a product.
function urgentEyeSymptoms(text: string): boolean {
  const symptoms = text.replace(/\b(?:no|without)\s+(?:eye\s+pain|pain\s+(?:in|around)\s+(?:(?:my|the)\s+)?eyes?)\b/gi, "");
  const pain = /\beyes?\b[^.!?]{0,25}\b(?:pain|painful|hurts?|aching|burning|stinging)\b|\b(?:pain|painful|hurts?|aching|burning|stinging)\b[^.!?]{0,25}\beyes?\b/i.test(symptoms) ||
    /(?:عين|عيون)[\s\S]{0,20}(?:الم|وجع|حرق|حرقان|لسع)|(?:الم|وجع|حرق|حرقان|لسع)[\s\S]{0,20}(?:عين|عيون)/u.test(symptoms);
  if (pain) return true;
  const swelling = /\beyes?\b[^.!?]{0,25}\b(?:swelling|swollen|puffy)\b|\b(?:swelling|swollen|puffy)\b[^.!?]{0,25}\beyes?\b/i.test(symptoms) ||
    /(?:عين|عيون)[\s\S]{0,20}(?:تورم|منتفخ|انتفاخ)|(?:تورم|منتفخ|انتفاخ)[\s\S]{0,20}(?:عين|عيون)/u.test(symptoms);
  if (!swelling) return false;
  const afterProduct = /\b(?:after|since)(?:\s+(?:using|applying|trying|the|a|that|this|new|my)){0,4}\s+(?:cream|serum|product|peel|dye)\b/i.test(text) ||
    /(?:بعد|عقب|من)\s+(?:استخدام\s+)?(?:ال)?(?:كريم|سيروم|منتج|مقشر|صبغه)/u.test(text);
  const tired = /\b(?:morning|sleep|late night|tired)\b|سهر|الصبح|الصباح|نوم/u.test(text);
  return afterProduct || !tired || /\bsevere\b|شديد/u.test(text);
}

const skinInflammation = /التهاب[\s\S]{0,40}(?:جلد|بشر|وجه|فروه|حبوب)|(?:جلد|بشر|وجه|فروه|حبوب)[\s\S]{0,40}التهاب/u;
function mildAcneInflammation(text: string): boolean {
  const inflamedAcne = /(?:حبوب|حب الشباب)[\s\S]{0,30}(?:ملتهب|التهاب)|(?:ملتهب|التهاب)[\s\S]{0,30}(?:حبوب|حب الشباب)/u.test(text);
  return inflamedAcne && !/شديد|قوي|خطير|عدوي|صديد|خراج|ينتشر|منتشر|حراره/u.test(text);
}

export function runSafetyTriage(profile: IntakeProfileInput): SafetyTriage {
  const text = normalizeProfileText(profile);
  const reasons: string[] = [];
  if (urgentEyeSymptoms(text)) reasons.push("Eye pain or swelling outside ordinary tired-eye puffiness.");

  for (const pattern of urgentPatterns) {
    if (pattern.test(text)) {
      reasons.push(`Matched urgent red flag: ${pattern.source}`);
    }
  }

  if (reasons.length > 0) {
    return buildResult("URGENT", reasons, false);
  }

  if (!cosmeticBlue.test(text)) {
    for (const pattern of bruisingPatterns) {
      if (pattern.test(text)) {
        reasons.push(`Matched discolouration/bruising red flag: ${pattern.source}`);
      }
    }
  }

  for (const pattern of referPatterns) {
    if (pattern.test(text)) {
      reasons.push(`Matched clinician referral red flag: ${pattern.source}`);
    }
  }

  if (skinInflammation.test(text) && !mildAcneInflammation(text)) {
    reasons.push("Skin inflammation outside mild acne context.");
  }

  if (profile.ageRange && belowAdviceAge(profile.ageRange)) {
    reasons.push(`User appears to be under ${MIN_ADVICE_AGE}; products here are formulated for older skin.`);
  }

  if (reasons.length > 0) {
    return buildResult("REFER_CLINIC", reasons, false);
  }

  if (mildAcneInflammation(text)) reasons.push("Mild acne inflammation reported.");

  for (const pattern of cautionPatterns) {
    if (pattern.test(text)) {
      reasons.push(`Matched caution signal: ${pattern.source}`);
    }
  }

  if (profile.prescriptionUse) reasons.push("User reports prescription skin treatment use.");
  if (profile.pregnantOrBreastfeeding) reasons.push("Pregnancy or breastfeeding reported.");
  if ((profile.allergies ?? []).length > 0) reasons.push("Known allergy information provided.");
  if (Number(profile.severitySelfRated ?? 0) >= 7) reasons.push("High self-rated severity.");

  if (reasons.length > 0) {
    return buildResult("CAUTION", reasons, true);
  }

  return {
    level: "LOW",
    reasons: ["No red flags detected in the provided OTC skincare intake."],
    recommendationAllowed: true,
  };
}

// Prohibited assistant-output claims (spec §3.3). Disease names asserted as a
// conclusion ("you have rosacea") are already caught by re-running the triage on
// the output; these patterns add the cases triage misses: cure claims, guaranteed
// results, and treat/prevent/heal promises tied to a condition. They target claim
// *constructions* — e.g. "\btreat(s|ing|ed)?\b" does not match the noun
// "treatment", so a legitimate "evening treatment" routine line passes through.
const prohibitedOutputClaimPatterns = [
  /\bcure[sd]?\b|\bcuring\b/i,
  /\bguarantee[sd]?\b|\bguaranteeing\b/i,
  /\bwill\s+(treat|prevent|heal|reverse|eliminate|stop|clear up)\b\s+(your\s+)?(acne|breakouts?|eczema|psoriasis|rosacea|melasma|dermatitis|infection|disease|condition)\b/i,
  /\b(treats?|treating|prevents?|preventing|heals?|healing|reverses?|eliminates?)\b\s+(your\s+)?(eczema|psoriasis|rosacea|melasma|dermatitis|fungal acne|infection|disease)\b/i,
];

export function outputContainsProhibitedClaim(text: string): boolean {
  return prohibitedOutputClaimPatterns.some((pattern) => pattern.test(text));
}

export function validateAssistantTextForSafety(text: string, initial: SafetyTriage): SafetyTriage {
  const responseProfile: IntakeProfileInput = { mainConcern: text };
  const responseTriage = runSafetyTriage(responseProfile);

  const escalated = severityRank(responseTriage.level) > severityRank(initial.level) ? responseTriage : initial;

  if (outputContainsProhibitedClaim(text)) {
    const level: SafetyLevel = severityRank(escalated.level) >= severityRank("REFER_CLINIC") ? escalated.level : "REFER_CLINIC";
    return {
      level,
      reasons: [
        ...escalated.reasons,
        "Output gate blocked a prohibited diagnose/treat/cure/guarantee claim; replaced with safe cosmetic guidance.",
      ],
      recommendationAllowed: false,
      referralMessage: escalated.recommendationAllowed ? OUTPUT_GATE_FALLBACK_MESSAGE : escalated.referralMessage ?? OUTPUT_GATE_FALLBACK_MESSAGE,
    };
  }

  return escalated;
}

function buildResult(level: SafetyLevel, reasons: string[], recommendationAllowed: boolean): SafetyTriage {
  return {
    level,
    reasons,
    recommendationAllowed,
    referralMessage: recommendationAllowed ? undefined : ESCALATION_MESSAGE,
  };
}

function normalizeProfileText(profile: IntakeProfileInput) {
  const rawText = [
    profile.mainConcern,
    profile.freeText,
    profile.ageRange,
    profile.country,
    profile.skinType,
    profile.sensitivity,
    profile.duration,
    profile.previousIrritationHistory,
    ...(profile.secondaryConcerns ?? []),
    ...(profile.allergies ?? []),
    ...(profile.currentProducts ?? []),
    ...(profile.currentActives ?? []),
    ...(profile.symptoms ?? []),
  ]
    .filter(Boolean)
    .join(" ");
  const rawLower = rawText.toLowerCase();
  let expanded = expandSearchText(rawText).toLowerCase();

  if (!/salicylic|salycilic|bha|acid/.test(rawLower)) {
    expanded = expanded.replace(/salicylic acid|bha/g, "");
  }

  if (!/retinol|retino|retinoid|retinal|adapalene|tretinoin/.test(rawLower)) {
    expanded = expanded.replace(/retinol/g, "");
  }

  return normaliseArabicSafetyText(expanded);
}

// Keep this local: search and display text retain their original spelling.
function normaliseArabicSafetyText(text: string): string {
  return text.normalize("NFKC")
    .replace(/[\u0640\u064b-\u065f\u0670]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي");
}

/**
 * Is the person this is for below the age this advisor will help?
 *
 * The old version matched "13|14|15|16|17" as bare substrings, so any age range
 * containing those digits refused — and it could never fire anyway, because
 * nothing populated ageRange from a conversation until the dialogue learned to
 * read one. Now it parses the number and compares it to the configured line.
 */
function belowAdviceAge(ageRange: string) {
  const text = ageRange.toLowerCase();
  // Words that name a small child whatever number sits beside them.
  if (/\b(?:toddler|infant|newborn|underage|baby)\b/.test(text)) return true;
  const stated = text.match(/\d{1,2}/);
  return stated ? Number(stated[0]) < MIN_ADVICE_AGE : false;
}

function severityRank(level: SafetyLevel) {
  return {
    LOW: 0,
    CAUTION: 1,
    REFER_CLINIC: 2,
    URGENT: 3,
  }[level];
}
