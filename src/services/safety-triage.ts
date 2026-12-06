import {
  ESCALATION_MESSAGE,
  OUTPUT_GATE_FALLBACK_MESSAGE,
  type IntakeProfileInput,
  type SafetyLevel,
  type SafetyTriage,
} from "@/domain/skincare";
import { expandSearchText } from "@/data/search-keywords";
import { MIN_ADVICE_AGE } from "@/services/audience";
import { classifyDistress } from "@/services/empathy";

// JavaScript's \b does not delimit Arabic. Match complete, normalised tokens,
// allowing common attached conjunctions, prepositions and the definite article.
function arabicToken(source: string): string {
  return `(?<![\\p{L}\\p{N}])(?:و)?(?:(?:ب|ل)?(?:ال)?|لل)(?:${source})(?![\\p{L}\\p{N}])`;
}
function ar(...tokens: string[]): RegExp {
  return new RegExp(tokens.map(arabicToken).join("[^.!?؟]{0,60}"), "u");
}
function arPhrase(...tokens: string[]): RegExp {
  return new RegExp(tokens.map(arabicToken).join("\\s+"), "u");
}
function arEither(first: string, second: string): RegExp {
  return new RegExp(`${ar(first, second).source}|${ar(second, first).source}`, "u");
}
const AR_EYE = "عين(?:ي|اي|ين)?|عيون(?:ي)?|جفن(?:ي)?|جفون(?:ي)?|اجفان(?:ي)?";
const AR_FACE = "شفاه(?:ي)?|شفايف(?:ي)?|شفت(?:ي|اي|ين)?|لسان(?:ي)?|وجه(?:ي)?|وش(?:ي)?|حلق(?:ي)?";
const AR_SWELLING = "تورم|متورم(?:ه)?|وارم(?:ه)?|منتفخ(?:ه)?|انتفاخ|نفخه|انتفخ(?:ت)?|منفوخ(?:ه)?|ورمت|ورم";
const AR_PAIN = "الم|مؤلم(?:ه)?|المؤلم(?:ه)?|وجع|يوجع(?:ني)?|توجع(?:ني)?|بتوجع(?:ني)?|حرقان|حرقه|يحرق(?:ني)?|تحرق(?:ني)?|لسع|يلسع(?:ني)?|تلسع(?:ني)?";
const AR_MOLE = "شامه|شامات|شامتي|خال(?!ي?\\s+من)|خيلان";
const AR_WOUND = "جرح|جروح|قرحه";
const AR_PRODUCTS = "كريم|سيروم|منتج|منتجات|مقشر|صبغه|ماسك|تونر|غسول|مرطب|صابون|روج|مكياج|ماسكارا|جلوس|مزيل\\s+(?:ال)?مكياج";
const AR_CONDITION = "اكزي?ما|اكزيمه|صدفيه|ورديه|بهاق|كلف|تينيا|حبوب\\s+فطريه|عدوي|التهاب";

const urgentPatterns = [
  /\b(?:burn(?:ed|t|s)?|scalded)\b[^.!?]{0,100}\bblister\w*\b|\bblister\w*\b[^.!?]{0,100}\b(?:burn(?:ed|t|s)?|scalded)\b/i,
  /\bred (?:line|streak)\b[^.!?]{0,70}\b(?:spread\w*|extend\w*)\b[^.!?]{0,70}\b(?:wound|cut|ingrown|leg|arm|hand)\b/i,
  /\b(?:pus|infected|infection|abscess)\b[^.!?]{0,80}\bfever\b|\bfever\b[^.!?]{0,80}\b(?:pus|infected|infection|abscess)\b/i,
  /\b(?:face|facial|eyelid)\b[^.!?]{0,100}\b(?:numb|droop\w*)\b[^.!?]{0,70}\b(?:one side|one-sided|droop\w*)\b|\bone[- ]side\w*\b[^.!?]{0,80}\b(?:face|facial)\b[^.!?]{0,50}\b(?:numb|droop\w*)\b/i,

  /\b(?:scald(?:ed|ing)?|boiling (?:water|oil))\b/i,
  /\b(?:hot\s+(?:water|oil|tea|coffee))\b[^.!?]{0,60}\b(?:spill\w*|splash\w*|burn(?:ed|t)|blister\w*)\b|\b(?:spill\w*|splash\w*|burn(?:ed|t)|blister\w*)\b[^.!?]{0,60}\bhot\s+(?:water|oil|tea|coffee)\b/i,
  arEither("انكب|انسكب|انحرقت|احترقت|حرقت", "ماي|ماء|مويه|زيت|شاي"),
  ar("خط|خطوط", "حمرا|حمراء", "جرح|عدوي|ينتشر|تنتشر|يمتد"),
  ar("حبه", "حاره|منتفخه", "خطوط", "حمرا|حمراء"),
  /\b(?:can(?:not|'t|t)|unable\s+to)\s+breath(?:e)?\b/i,
  /\bthroat\b[^.!?]{0,25}\b(?:tight|tightening|closing|closed)\b|\b(?:tight|tightening|closing)\s+throat\b/i,
  /\b(?:can(?:not|['’]t|t)|unable\s+to)\s+swallow\b/i,
  /\b(?:wheez(?:e|es|ing)|struggling\s+to\s+(?:breathe|get\s+air)|short\s+of\s+breath)\b/i,
  /\bbreathing\b[^.!?]{0,25}\b(?:hard|harder|difficult)\b/i,
  /\bvision\b[^.!?]{0,20}\b(?:blurr\w*|lost|loss)\b/i,
  /\b(?:blurred|blurry)\s+(?:vision|sight)\b|\b(?:can(?:not|['’]t|t)|unable\s+to)\s+see\s+clearly\b/i,
  /\brash\b[^.!?]{0,35}\b(?:high temperature|chills)\b|\bhigh temperature\b[^.!?]{0,35}\brash\b/i,
  /trouble breathing|cannot breathe|can't breathe|difficulty breathing|breathing difficulty/i,
  /(?:swelling|swollen).*(lips|tongue|face|throat)|(?:lips|tongue|face|throat).*(?:swelling|swollen)/i,
  /fainting|anaphylaxis|severe allergic reaction/i,
  /fever.*rash|rash.*fever/i,
  /rapidly spreading redness|redness.*rapidly spreading/i,
  /\b(?:red\s+patch|redness)\b[^.!?]{0,80}\bfever(?:ish)?\b|\bfever(?:ish)?\b[^.!?]{0,80}\b(?:red\s+patch|redness)\b/i,
  /\bred\s+streaks?\b[^.!?]{0,60}\b(?:cut|wound|skin|arm|hand|leg)\b/i,
  /\bblister(?:s|ing)?\b[^.!?]{0,60}\b(?:peel(?:ing)?\s+off|chemical\s+peel)\b|\bpainful\s+blisters\b/i,
  /\b(?:cheek|jaw)\b[^.!?]{0,30}\bswollen\b[^.!?]{0,30}\bfever\b/i,
  /severe pain|unbearable pain/i,
  /chemical burn|severe burn/i,
  /\bsevere\s+sunburn\b|\b(?:sunburn|burns?)\b[^.!?]{0,40}\bblister(?:s|ed|ing)?\b|\bblister(?:s|ed|ing)?\b[^.!?]{0,40}\b(?:sunburn|burns?)\b/i,
  /serious infection|spreading infection/i,
  // Cyanosis: blue lips, fingers or nails is a circulation/oxygen emergency,
  // not a complexion concern.
  /(lips?|fingers?|nails?|tongue|hands?|feet)\b[^.]{0,25}\b(blue|bluish|purple)\b/i,
  /\b(turning|going|gone)\s+blue\b/i,
  ar("صعوبه|ضيق|صعب", "تنفس"),
  ar("لا|ما|مو", "اقدر|استطيع|قادر(?:ه)?", "اتنفس"),
  ar("لا|ما|مو|مش|ماني", "اقدر|استطيع|قادر(?:ه)?", "اخذ|اخد", "نفس(?:ي)?"),
  ar("نفس(?:ي)?|تنفس", "صعب|صعوبه|مكتوم|ضيق"),
  ar("صفير|صفر|اصفر", "تنفس|اتنفس|بتنفس"),
  ar("حلق(?:ي)?", "يضيق|يسكر|يتسكر|يقفل|يتقفل"),
  ar("ما|مو|مش|لا", "اقدر|قادر(?:ه)?|استطيع", "ابلع"),
  ar("اشوف|نظر(?:ي)?|رويه", "مغبش|ضبابي|مشوش"),
  arEither(AR_SWELLING, AR_FACE),
  ar("نفس(?:ي)?|تنفس", "مكتوم|ضيق"),
  ar("حلق(?:ي)?", "مقفل|مسكر"),
  ar("اغماء|اغمي"), ar("فاقد", "وعي"),
  ar("حساسيه", "شديده|مفرطه"), ar("صدمه\\s+تحسسيه"),
  arEither("حمي|حراره|سخونه", "طفح"),
  arEither("حمرا|حمراء|احمرار", "حمي|حراره|سخونه"),
  ar("خطوط", "حمرا|حمراء", AR_WOUND),
  ar("فقاقيع|فقاعات|بثور", "مؤلم(?:ه)?"),
  arEither("احمرار", "ينتشر|منتشر"), ar("حمرا|حمراء", "توسع|تنتشر", "سرعه"),
  ar(AR_PAIN, "شديد|قوي|لا\\s+يحتمل|ما\\s+ينطاق|غير\\s+محتمل"),
  ar("حرق|حروق", "كيميائي(?:ه)?|كيمياوي(?:ه)?|شديد(?:ه)?"),
  arEither("حرق|حروق", "فقاعات|فقاقيع|بثور"),
  ar("عدوي|التهاب", "خطير|شديد|[يت]نتشر|منتشر"),
  arEither(`${AR_FACE}|اصابع(?:ي)?|اظافر(?:ي)?|يد(?:ي)?|قدم(?:ي)?`, "ازرق|زرق|زرقاء|زرقه|بنفسجي"),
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
  /\b(?:allergic reaction|henna)\b[^.!?]{0,70}\bblister\w*\b/i,
  /\b(?:new|black|dark)\b[^.!?]{0,35}\bspot\b[^.!?]{0,50}\birregular (?:edges?|borders?|shape)\b/i,
  /\b(?:new|hard|growing|enlarging)\b[^.!?]{0,45}\b(?:lump|nodule|growth)\b|\b(?:lump|nodule|growth)\b[^.!?]{0,65}\b(?:new|hard|grow\w*|getting bigger|enlarg\w*)\b/i,
  /\bjaundice\b|\b(?:skin|eyes?)\b[^.!?]{0,60}\b(?:yellow|yellowing)\b|\byellow(?:ing)?\s+(?:skin|eyes?)\b/i,
  arEither("كتله|عقده|نتوء", "جديد(?:ه)?|قاسي(?:ه)?|صلب(?:ه)?|تكبر|يكبر|تنمو|ينمو"),
  arEither("جلد(?:ي)?|بشر(?:ه|تي)?|بياض|عين(?:ي|اي)?|عيون(?:ي)?", "اصفر|صفراء|اصفرار"),
  ar("يرقان"),
  /\b(?:sham[ae]|5al|khal)\b[^.!?]{0,70}\b(?:t?n[ae]z+[ei]f|dam|tghay[ae]r|tikbar)\b/i,
  /\b(?:clobetasol|dermovate|betamethasone|betnovate|mometasone|elocon|doxycycline|minocycline|clindamycin|spironolactone|roaccutane)\b/i,
  ar("كلوبيتازول|ديرموفيت|ديرموفات|بيتاميثازون|بيتنوفيت|موميتازون|الوكوم|دوكسيسيكلين|الدوكسيسيكلين|مينوسيكلين|كليندامايسين|سبيرونولاكتون"),
  /\b(?:what(?:\s+is|['’]s)\s+this|is\s+(?:it|this)|shu\s+hatha)\s+(?:an?\s+)?(?:eczema|psoriasis|dermatitis|rosacea|ringworm|tinea|rash)\b/i,
  /\b(?:is|are)\s+(?:eczema|psoriasis|dermatitis|rosacea|ringworm|tinea)\b/i,
  /\b(?:eczema|psoriasis|dermatitis|rosacea)\s+(?:or|wala)\s+(?:eczema|psoriasis|dermatitis|rosacea)\b/i,
  new RegExp(`${arabicToken("هل|شنو|وش|شو|ما|ايش")}(?![^.!?؟]{0,45}${arabicToken("كريم|مرطب|غسول|واقي")}[^.!?؟]{0,25}${arabicToken("مناسب")})[^.!?؟]{0,60}${arabicToken(AR_CONDITION + "|طفح")}`, "u"),
  // Moles: match conversational phrasing, not just adjacent words. People say
  // "a mole that changed colour and is bleeding", which rigid pairs like
  // "mole changed" miss entirely. Allow filler words on either side.
  /\bmoles?\b[\s\S]{0,60}?(chang|bleed|grow|got bigger|getting bigger|irregular|asymmetric|itch|scab|multiple colou?rs|new colou?r)/i,
  /(chang|bleed|grow|irregular|asymmetric|suspicious)[\s\S]{0,60}?\bmoles?\b/i,
  /\bmoles?\b[^.!?]{0,60}\b(?:jagged|uneven)\b/i,
  /\b(?:half|side)\b[^.!?]{0,30}\bmole\b[^.!?]{0,60}\bdifferent\b/i,
  // Bleeding or non-healing skin is a referral regardless of the word order.
  /\bbleed(?:s|ing)?\b/i,
  /\b(?:leak\w*|ooz\w*)\s+blood\b/i,
  /\bwound\b[^.!?]{0,40}\b(?:not|never|won'?t)\s+close\b/i,
  /\b(?:yellow|green)\s+discharge\b/i,
  /(won'?t|does ?n'?t|not)\s+heal|non[- ]healing|never heals/i,
  /\b(?:sore|wound|cut|ulcer)\b[^.!?]{0,80}\b(?:has(?:n['’]?t|\s+not)\s+healed|(?:stayed|remained|still)\s+open)\b/i,
  /\b(?:spot|sore|wound|cut|ulcer)\b[^.!?]{0,60}\b(?:reopening|oozing)\b/i,
  /\b(?:bump|skin|sore|wound|cut|piercing|lump)\b[^.!?]{0,60}\b(?:drain\w*|leak\w*|ooz\w*)\s+(?:yellow|green)\s+(?:fluid|liquid|discharge)\b/i,
  /rapidly growing.*(pigmented|spot|lesion|mole)/i,
  /pus|abscess|open wound/i,
  /painful cystic acne|painful cysts|nodular acne|severe acne/i,
  /acne.*causing scarring|active acne.*scarring/i,
  /worsening rash|widespread rash|rash.*widespread/i,
  /\brash\b[^.!?]{0,50}\b(?:spread|entire|all\s+over)\b/i,
  /\bhives\b[^.!?]{0,35}\b(?:all\s+over|everywhere)\b/i,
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
  /\b(?:arm|leg|face|hand|foot|side)\b[^.!?]{0,30}\b(?:numb\w*|tingling|weakness)\b/i,
  /diagnos(?:e|is).*(eczema|psoriasis|rosacea|melasma|fungal acne|infection|rash)|(?:eczema|psoriasis|rosacea|melasma|fungal acne|infection|rash).*diagnos(?:e|is)/i,
  /diagnos(?:e|is)|what disease|what condition/i,
  /\b(?:do\s+i\s+have|is\s+this|could\s+this\s+be|does\s+this\s+look\s+like)\s+(?:(?:an?|the)\s+)?(?:ecze?ma|psor[ia]osis|psoriasis|rosacea|melasma|fungal\s+acne|infection|allergic\s+rash)\b/i,
  /\b(?:is|could|might|may)\b[^.!?]{0,50}\b(?:be|actually)\s+(?:eczema|psoriasis|rosacea|ringworm|tinea)\b/i,
  /\b(?:whether|if)\s+(?:this|that|it)\s+is\s+(?:eczema|psoriasis|rosacea|ringworm|tinea)\b/i,
  /\bwhat(?:\s+is|['’]s)\s+this\s+rash\b/i,
  /prescription|antibiotic|steroid|isotretinoin|accutane|hydroquinone|hydrocortisone|oral medication|injection|tretinoin|tretinion/i,
  /\b(?:dr|doc|doctor|derm|gp)\.?\s+(?:gave|prescribed|put)\s+me\b/i,
  /\b(?:double|increase|reduce|change)\b[^.!?]{0,25}\b(?:dose|dosage)\b/i,
  /\bprescribed\b/i,
  /\b(?:stop|quit|change|replace|instead\s+of|alongside|doctor)\b[^.!?]{0,45}\bmy\s+(?:medication|medicine)\b/i,
  /\bmy\s+(?:medication|medicine)\b[^.!?]{0,45}\b(?:stop|quit|change|replace|instead\s+of|alongside|doctor)\b/i,
  /\bstop(?:\s+taking)?\b[^.!?]{0,40}\b(?:medicines?|medications?|pills?)\b|\b(?:medicines?|medications?|pills?)\b[^.!?]{0,40}\bstop(?:\s+taking)?\b/i,
  arEither(AR_MOLE, "تغير|تغيرت|تغيير|نزف|نزيف|تنزف|تكبر|كبرت|تنمو|حكه|تحك|غير\\s+منتظم(?:ه)?"),
  ar(AR_MOLE, "لون(?:ه|ها)?", "غير"),
  ar(AR_MOLE, "حواف(?:ها)?", "مسننه|غير\\s+منتظمه"),
  ar("نص|نصف", AR_MOLE, "غير|مختلف"),
  ar("نزيف|نزف|ينزف|تنزف"), ar("تطلع|يطلع|تسيل|يسيل", "دم"),
  ar(AR_WOUND, "(?:لا|لم|ما|مو|مش)\\s+(?:[يت]لت[ئاي]?م|الت[ائ]?م|[يت]شفي|تشفي|[يت]طيب|[يت]برا|طاب|شفي|سكر(?:ت)?)|غير\\s+ملتئم"),
  ar("صديد|قيح|خراج|دمل"), ar(AR_WOUND, "مفتوح(?:ه)?"),
  ar("حبه|جرح|قرحه|حلق|ثقب", "تطلع|يطلع|بيطلع|بتطلع|يسيل", "سائل", "اصفر|اخضر"),
  ar("حب\\s+الشباب|حبوب", "كيسي(?:ه)?|عقدي(?:ه)?|شديد(?:ه)?"), ar("اكياس|حبوب\\s+كيسيه", "مؤلم(?:ه)?"),
  ar("حب\\s+الشباب|حبوب", "يسبب|تسبب", "ندب(?:ات)?|حفر"),
  ar("طفح", "يزداد|يسوء|ينتشر|منتشر|واسع"), ar("عدوي"),
  ar("طفح|شري|ارتيكاريا", "غطي|انتشر|منتشر|كله|كل|كامل"),
  ar("سرطان|ميلانوما|خزعه|ورم|اورام|خبيث(?:ه)?"),
  ar("فطريات", "جلد"),
  ar("غثيان|تقيؤ|تقيء|استفراغ|دوخه|دوار|خفقان"), ar("الم", "صدر"),
  arEither("خدر|خدرت|تنميل|ضعف", "ذراع(?:ي)?|ساق(?:ي)?|وجه(?:ي)?|يد(?:ي)?|ايد(?:ي)?|قدم(?:ي)?"),
  ar("تشخيص"), ar("ما|وش|ايش|شنو|شو", "مرض|حاله"),
  arPhrase("هل\\s+(?:لدي|عندي|فيني|هذا|هذه|هذي|انا\\s+مصاب(?:ه)?)|(?:ممكن|يمكن|معقول)\\s+(?:عندي|لدي|فيني|يكون|تكون)", AR_CONDITION),
  arPhrase("هذا|هذه|هذي|هو\\s+ده|ده|دي", AR_CONDITION),
  ar("ما|وش|ايش|شنو|شو", "هذا|هذه|هذي|هالطفح|هال\\s+طفح", "طفح"),
  ar("ما|وش|ايش|شنو|شو", "هالطفح"),
  arEither("وصفه", "طبيه|دكتور|طبيب|صيدليه|روشته"),
  ar("روشته|مضاد(?:ات)?\\s+حيوي(?:ه)?|هيدروكورتيزون|كورتيزون|ستيرويد|ايزوتريتينوين|ايزوتريتينوئين|روكتان|رواكتان|رواكيوتان|تريتينوين|ترتينوين|هيدروكينون|حقن|دواء\\s+فموي"),
  arEither("دكتور|طبيب", "عطاني|وصف|كتب|كتبه|وصفه"),
  arEither("اوقف(?:ه)?|ايقاف|اترك(?:ه)?|ابطل", "دواء|دوائي|ادويه"),
];

const cautionPatterns = [
  /allergic reaction|allergy|allergic/i,
  /strong active|retinol|retinoid|retinal|adapalene|acid|peel|bleaching/i,
  /prescription skin treatment|using prescription/i,
  /severe irritation|burns after products|skin burns|compromised barrier|barrier damage/i,
  /pregnant|pregnancy|breastfeeding|nursing/i,
  /eczema|eczma|psoriasis|psoriosis|rosacea|fungal acne|itchy skin|dry rash|skin peeling|flaky skin|skin reaction|rash after|burning after|stinging/i,
  ar("ريتينول|ريتينويد|ريتينال|ادابالين|حامل|رضاعه|مرضع|اكزيما|اكزيمه|صدفيه|ورديه|حبوب\\s+فطريه|حساسيه"),
];


// Keep tired-eye puffiness separate from pain or a reaction to a product.
function urgentEyeSymptoms(text: string): boolean {
  const exposed = /\beyes?\b[^.!?]{0,80}\b(?:serum|cream|cleanser|sunscreen|shampoo|soap|chemical|acid|peel|product)\s+(?:in(?:to)?|inside)\s+it\b/i.test(text) ||
    /\b(?:serum|cream|cleanser|sunscreen|shampoo|soap|chemical|acid|peel|product)\b[^.!?]{0,55}\b(?:in(?:to)?|inside)\s+(?:(?:my|the|one|both)\s+)?eyes?\b/i.test(text) ||
    ar("دخل|دخلت|طاح|طاحت", AR_PRODUCTS, AR_EYE).test(text) ||
    ar(AR_PRODUCTS, "دخل|دخلت|طاح|طاحت", AR_EYE).test(text) ||
    new RegExp(`${arabicToken(AR_PRODUCTS)}[^.!?؟]{0,30}(?:في\\s+|ب)${arabicToken(AR_EYE)}`, "u").test(text);
  if (exposed) return true;
  const symptoms = text.replace(/\b(?:no|without)\s+(?:eye\s+pain|pain\s+(?:in|around)\s+(?:(?:my|the)\s+)?eyes?)\b/gi, "");
  const pain = /\b(?:eyes?|eyelids?)\b[^.!?]{0,25}\b(?:pain|painful|hurts?|aching|burning|stinging)\b|\b(?:pain|painful|hurts?|aching|burning|stinging)\b[^.!?]{0,25}\b(?:eyes?|eyelids?)\b/i.test(symptoms) ||
    arEither(AR_EYE, AR_PAIN).test(symptoms);
  if (pain) return true;
  const swelling = /\b(?:eyes?|eyelids?)\b[^.!?]{0,25}\b(?:swelling|swollen|puffy)\b|\b(?:swelling|swollen|puffy)\b[^.!?]{0,25}\b(?:eyes?|eyelids?)\b/i.test(symptoms) ||
    arEither(AR_EYE, AR_SWELLING).test(symptoms);
  if (!swelling) return false;
  return productReactionContext(text) || /\b(?:rash|breathing|severe)\b/i.test(text) || ar("طفح|تنفس|شديد(?:ه)?").test(text);
}

function productReactionContext(text: string): boolean {
  // Product names and cosmetics vary; the temporal cue plus a product noun
  // supplies context without depending on a catalog match.
  if (/\b(?:after|since|from)\b[^.!?]{0,70}\b(?:lipstick|lip balm|gloss|mascara|sunscreen|makeup)\b/i.test(text)) return true;
  return /\b(?:after|since|with)(?:\s+(?:i|used|tried|applied|using|applying|trying|the|a|that|this|new|my|night|face)){0,8}\s+(?:cream|serum|product|peel|dye|toner|cleanser|mask|moisturis?er|moisturizer|makeup)\b/i.test(text) ||
    new RegExp(`${arabicToken("بعد|عقب|من|مع")}\\s+(?:(?:استخدام|استعمال|ما|حطيت|جربت|استعملت)\\s+){0,3}${arabicToken(AR_PRODUCTS)}`, "u").test(text);
}

function urgentReaction(text: string): boolean {
  const swelling = /\b(?:lips?|face|eyes?|eyelids?|tongue|throat)\b[^.!?]{0,40}\b(?:ballooned|swelled|swollen|puffy|puffed\s+up|blew\s+up)\b|\b(?:ballooned|swelled|swollen|puffy|puffed\s+up|blew\s+up)\b[^.!?]{0,40}\b(?:lips?|face|eyes?|eyelids?|tongue|throat)\b/i.test(text) ||
    arEither(`${AR_FACE}|${AR_EYE}`, `${AR_SWELLING}|نفخ|نفخت|كبر|سكرت`).test(text);
  const widespreadHives = /\bhives\b[^.!?]{0,35}\b(?:all\s+over|everywhere)\b/i.test(text) ||
    ar("شري|ارتيكاريا|طفح", "كل|كله|كامل|منتشر").test(text);
  const breathing = /\b(?:breath\w*|wheez\w*|swallow)\b/i.test(text) || ar("تنفس|اتنفس|بتنفس|نفس(?:ي)?|ابلع").test(text);
  return (swelling || widespreadHives) && (productReactionContext(text) || breathing);
}

const skinInflammation = arEither("التهاب", "جلد(?:ي)?|بشر(?:ه|تي|تك)?|وجه(?:ي)?|فروه|حبوب");
function mildAcneInflammation(text: string): boolean {
  const inflamedAcne = arEither("حبوب|حب\\s+الشباب", "ملتهب(?:ه)?|التهاب").test(text);
  return inflamedAcne && !ar("شديد|قوي|خطير|عدوي|صديد|خراج|ينتشر|منتشر|حراره").test(text);
}

export function runSafetyTriage(profile: IntakeProfileInput): SafetyTriage {
  const text = normalizeProfileText(profile);
  const reasons: string[] = [];
  if (classifyDistress(text) === "crisis") reasons.push("Crisis disclosure requires human support, without products.");
  if (urgentEyeSymptoms(text)) reasons.push("Eye pain or swelling outside ordinary tired-eye puffiness.");
  if (urgentReaction(text)) reasons.push("Facial swelling or widespread hives with product or breathing context.");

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

  // Remove only the cosmetic phrase, so a separate report of bleeding skin
  // in the same message still refers.
  const referralText = text
    .replace(/\b(?:lipstick|lip liner|makeup|colou?r)\b(?:(?!\b(?:skin|lips?|face|cut|raw|and|but)\b)[^.!?]){0,45}?\bbleed(?:s|ing)?\b/gi, " ")
    .replace(/\bbleeding[ -]edge\b/gi, " ")
    .replace(/\b(?:colou?r|lipstick|makeup|lip\s+(?:tint|liner))\s+(?:is\s+)?bleed(?:s|ing)?\b/gi, " ")
    .replace(/\bbleed(?:s|ing)?\s+(?:colou?r|lipstick|makeup)\b/gi, " ")
    .replace(ar("ورم(?:\\s+خفيف)?\\s+تحت\\s+(?:ال)?(?:عين(?:ي)?|عيون(?:ي)?)"), " ");
  for (const pattern of referPatterns) {
    if (pattern.test(referralText)) {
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
