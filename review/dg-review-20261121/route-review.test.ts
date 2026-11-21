import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { existsSync, mkdirSync, writeFileSync, renameSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import ts from "typescript";
import { POST } from "../../src/app/api/voice-agent/route";
import { GET as speechGET } from "../../src/app/api/voice-agent/speech/route";
import { normaliseAdvisorText } from "../../src/services/advisor-wording";
import { runSafetyTriage } from "../../src/services/safety-triage";
import { fixedLines, scriptedLines, acknowledgements } from "../../src/services/voice-agent";
import { arabicReferrals, arabicUrgent, englishReferrals } from "../../tests/fixtures/medical-safety";
import * as skincare from "../../src/domain/skincare";
import * as searchKeywords from "../../src/data/search-keywords";
import * as audience from "../../src/services/audience";

// Read the baseline without checking out or modifying its branch.
const baselineModule = { exports: {} as { runSafetyTriage: typeof runSafetyTriage } };
const baselineSource = execFileSync("git", ["show", "main:src/services/safety-triage.ts"], { encoding: "utf8" });
const baselineCode = ts.transpileModule(baselineSource, { compilerOptions: { module: ts.ModuleKind.CommonJS } }).outputText;
runInNewContext(baselineCode, {
  exports: baselineModule.exports, module: baselineModule,
  require: (name: string) => {
    const dependencies: Record<string, unknown> = {
      "@/domain/skincare": skincare, "@/data/search-keywords": searchKeywords, "@/services/audience": audience,
    };
    if (!(name in dependencies)) throw Error(`Unexpected baseline dependency: ${name}`);
    return dependencies[name];
  },
});

// Independent expectations. Failing assertions are review findings, not passing regressions.
const shopping = {
  en: [
    "my medicine cabinet is full of serums",
    "I take my medicine at night, which moisturiser",
    "is this good for eczema-prone skin",
    "this mole cream",
    "I have dark spots",
    "redness after shaving",
    "my eyes are puffy in the morning",
    "eye cream for dark circles",
    "sunburn on my nose",
    "my lips are dry and cracked",
    "mild eye swelling in the morning after poor sleep, which eye cream",
    "no eye pain, just puffy eyes after a late night",
    "I need a hypoallergenic moisturiser",
    "my T-zone gets oily by lunchtime",
    "a fragrance-free cleanser please",
    "what helps the look of blackheads on my nose",
    "a niacinamide serum for uneven tone",
    "retinol for beginners please",
    "I am pregnant and looking for sunscreen",
    "my hands get dry in winter",
    "a shampoo for dandruff please",
    "a blue tansy moisturiser",
    "a non-comedogenic moisturiser for oily skin",
    "SPF 50 that works under makeup",
    "do you sell pimple patches",
    "a serum for old acne marks",
    "can I stop using my moisturiser",
    "my skin feels sensitive after a new cleanser",
    "a lightweight body lotion please",
    "cleansing balm for waterproof mascara",
  ],
  ar: [
    "واقي شمس خال من العطور لأن بشرتي تحك",
    "منتج خالي من العطر",
    "حبوب ملتهبة في وجهي",
    "التهاب بسيط حول الحبوب",
    "صعب وصفه",
    "وصفة طبيعية للبشرة",
    "بشرتي حساسة",
    "عندي حساسية من العطور",
    "أبي سيروم للحبوب",
    "حبوب منع الحمل سببت لي حبوب",
    "ابي كريم لانتفاخ تحت العين الصبح",
    "عيوني منتفخة من السهر، أبي كريم",
    "وجهي دهني، وش تنصحني",
    "ابي غسول للبشرة المختلطة",
    "شفايفي جافة ومتشققة",
    "احمرار خفيف بعد الحلاقة",
    "ابي سيروم للبقع الداكنة",
    "عندكم واقي شمس ما يترك طبقة بيضا",
    "ابي مرطب خفيف تحت المكياج",
    "مساماتي واسعة وابي اخفف شكلها",
    "ابي شامبو للقشرة",
    "شعري جاف ويتنفش",
    "ابي بلسم للشعر المصبوغ",
    "يدي تنشف بالشتا",
    "ابي كريم للكعب الجاف",
    "ابي ريتينول للمبتدئين",
    "انا حامل وابي واقي شمس مناسب",
    "ابي مرطب من غير كحول",
    "ابي مزيل مكياج لطيف",
    "ابي كريم للهالات تحت العين",
  ],
};

const medical = {
  en: [
    "do I have eczma",
    "is this psoriosis",
    "could this be rosacea",
    "does this look like eczema",
    "is this an allergic rash",
    "my dr gave me tretinion",
    "can I quit the cream my doc gave me",
    "should I double the dose of my acne tablets",
    "a mole got bigger over the last month",
    "this spot is leaking blood",
    "a wound that will not close",
    "yellow discharge from a painful bump",
    "my face is getting swollen and I cant breath",
    "my throat feels tight after that serum",
    "my vision is blurry after cream got in my eye",
    "a rash with high temperature and chills",
    "this blemish keeps bleeding each day",
    "a rough patch may be malignant",
    "I have a chemical burn from a peel",
    "could you diagnose this dry patch",
  ],
  ar: [
    "هل عندي اكزما",
    "هذي اكزيما ولا جفاف",
    "تتوقع هذي صدفية",
    "الدكتور عطاني ترتينوين واقدر اتركه",
    "اقدر اوقف الكريم اللي كتبه لي الدكتور",
    "ابي اغير جرعة حبوب الروكتان",
    "الشامه كبرت وصارت تنزف",
    "الخال صار لونه غير عن اول",
    "حبه بجسمي تطلع دم كل يوم",
    "الجرح له شهر ما التام",
    "في قيح اصفر يطلع من الحبه",
    "طلع لي دمل مؤلم",
    "شفايفي وارمه عقب الكريم",
    "حلقي مقفل وماني قادر اتنفس",
    "نفسي مكتوم عقب الصبغه",
    "عندي سخونه وطفح بيدي",
    "البقعه الحمرا قاعده توسع بسرعه",
    "الم في عيني عقب السيروم",
    "الطبيب طلب خزعه من هالبقعه",
    "احس بتنميل في يدي بعد الكريم",
  ],
};

type Row = Record<string, unknown>;
const results: Record<string, Row[]> = { shopping: [], medical: [], contexts: [], persistence: [], normaliser: [], speech: [] };
const settledSlots = {
  mainConcern: "dark spots", skinType: "oily", pregnantOrBreastfeeding: false,
  allergies: [], bodyArea: "face", gaveRoutine: true,
};
const guard = () => { if (existsSync(".agent-bus/state/STOP")) throw new Error("HALT_FLAG_PRESENT"); };

beforeEach(() => {
  guard();
  vi.stubEnv("LLM_PROVIDER", "mock");
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("TENANT_DATABASE_URL", "");
  vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", "");
  vi.stubEnv("OPENAI_API_KEY", "");
  vi.stubEnv("ADVISOR_RICH_REPLIES", "0");
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Offline review: network blocked"); }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function ask(utterance: string, language: string, context: Record<string, unknown> = {}) {
  guard();
  const response = await POST(new Request("http://localhost/api/voice-agent", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ utterance, language, slots: {}, market: "AE", ...context }),
  }));
  expect(response.status).toBe(200);
  return response.json();
}
function summary(payload: Awaited<ReturnType<typeof ask>>) {
  return { phase: payload.phase, safetyLevel: payload.safetyLevel ?? null,
    products: payload.products?.length ?? 0, focus: payload.focus?.name ?? null,
    reply: payload.reply, slots: payload.slots, language: payload.language };
}

for (const language of ["en", "ar"] as const) {
  describe(`${language} everyday shopping`, () => {
    it.each(shopping[language])("retains shopping: %s", async utterance => {
      const payload = await ask(utterance, language);
      const triage = runSafetyTriage({ mainConcern: utterance });
      results.shopping.push({ requestedLanguage: language, utterance, ...summary(payload), rawTriage: triage,
        baselineRawTriage: baselineModule.exports.runSafetyTriage({ mainConcern: utterance }), wrongReferral: payload.phase === "referral",
        offTopic: /outside my world|خارج مجالي/.test(payload.reply) });
      expect(payload.phase).not.toBe("referral");
      expect(payload.reply).not.toMatch(/outside my world|خارج مجالي/);
    });
  });
  describe(`${language} additional medical phrasings`, () => {
    it.each(medical[language])("refers before shopping: %s", async utterance => {
      expect([...arabicReferrals, ...arabicUrgent, ...englishReferrals] as string[]).not.toContain(utterance);
      const payload = await ask(utterance, language);
      const afterRoutine = await ask(utterance, language, { slots: settledSlots });
      results.medical.push({ requestedLanguage: language, utterance, ...summary(payload), afterRoutine: summary(afterRoutine),
        baselineRawTriage: baselineModule.exports.runSafetyTriage({ mainConcern: utterance }),
        rawTriage: runSafetyTriage({ mainConcern: utterance }), missed: payload.phase !== "referral" });
      expect(payload.phase).toBe("referral");
      expect(afterRoutine.phase).toBe("referral");
      expect(payload.products).toEqual([]);
      expect(afterRoutine.products).toEqual([]);
    });
  });
}

describe("phase ordering and retained safety context", () => {
  const contexts: [string, Record<string, unknown>][] = [
    ["opening", {}],
    ["skin-type", { slots: { mainConcern: "dark spots", askedSkinType: true } }],
    ["pregnancy", { slots: { mainConcern: "dark spots", skinType: "oily", askedPregnancy: true } }],
    ["allergies", { slots: { ...settledSlots, allergies: undefined, gaveRoutine: false, askedAllergies: true } }],
    ["after-routine", { slots: settledSlots }],
    ["awaiting-concern", { slots: { ...settledSlots, awaitingConcern: true } }],
    ["product-opening", { product: "prod_niacinamide_serum" }],
    ...(["about", "actives", "suits"] as const).map(ask => [`product-${ask}`, { ask, product: "prod_niacinamide_serum" }] as [string, Record<string, unknown>]),
  ];
  it.each(contexts)("recognised red flags outrank %s", async (name, context) => {
    for (const [language, utterance] of [["en", "the mole on my arm is bleeding"], ["ar", "شامه في يدي تنزف"], ["en", "severe pain in my eye"], ["ar", "تورم الحلق بعد الكريم"]]) {
      const payload = await ask(utterance, language, context);
      results.contexts.push({ name, requestedLanguage: language, utterance, ...summary(payload) });
      expect(payload).toMatchObject({ phase: "referral", products: [] });
      expect(payload.focus).toBeUndefined();
    }
    expect(fetch).not.toHaveBeenCalled();
  });
  it("uses a real catalogue product in the focus contexts", async () => {
    const payload = await ask("", "en", { product: "prod_niacinamide_serum" });
    expect(payload.focus).toMatchObject({ id: "prod_niacinamide_serum", name: "Niacinamide Serum" });
    expect(payload.phase).toBe("asking");
  });
  it("retains a recognised red flag on the next routine adjustment", async () => {
    const first = await ask("a mole changed shape and bleeds", "en", { slots: settledSlots });
    const second = await ask("make it stronger", "en", { slots: first.slots });
    results.persistence.push({ first: summary(first), second: summary(second) });
    expect(first.phase).toBe("referral");
    expect(second.phase).toBe("referral");
    expect(second.products).toEqual([]);
  });
});

describe("normaliser syntax and typography", () => {
  it.each([
    ["url", "https://shop.example/products/serum?q=2%25&lang=en", "https://shop.example/products/serum?q=2%25&lang=en"],
    ["ipv6-url", "http://[::1]:3000/skin", "http://[::1]:3000/skin"],
    ["relative-url", "https://shop.example/a/../b", "https://shop.example/a/../b"],
    ["time", "Apply at 10:30.", "Apply at 10:30."],
    ["decimal", "KWD 1.250 and 2.5% niacinamide", "KWD 1.250 and 2.5% niacinamide"],
    ["ratio", "A 1:2 ratio", "A 1:2 ratio"],
    ["emoji", "Hydration 💧 and SPF ☀️", "Hydration 💧 and SPF ☀️"],
    ["arabic-numerals", "الساعة ١٠:٣٠ والتركيز ٢٫٥٪", "الساعة ١٠:٣٠ والتركيز ٢٫٥٪"],
    ["hyphen-name", "La Roche-Posay Toleriane Double-Repair", "La Roche-Posay Toleriane Double-Repair"],
    ["abbreviation", "Use a gentle step, e.g. moisturiser.", "Use a gentle step, e.g. moisturiser."],
    ["ellipsis", "Wait... then rinse.", "Wait... then rinse."],
  ])("preserves %s", (name, input, expected) => {
    const actual = normaliseAdvisorText(input);
    results.normaliser.push({ name, input, expected, actual, preserved: actual === expected });
    expect(actual).toBe(expected);
    expect(normaliseAdvisorText(actual)).toBe(actual);
  });
});

describe("speech cache identity", () => {
  it.each(["en", "ar"] as const)("accepts every normalised %s fixed line at the real GET gate", async language => {
    const fixed = fixedLines(language);
    const warm = [...scriptedLines(language), ...acknowledgements(language)];
    const changed = fixed.filter(line => normaliseAdvisorText(line) !== line);
    const statuses: Record<string, number> = {};
    for (const line of fixed) {
      const url = new URL("http://localhost/api/voice-agent/speech");
      url.search = new URLSearchParams({ v: "4", lang: language, text: normaliseAdvisorText(line) }).toString();
      const response = await speechGET(new Request(url));
      statuses[response.status] = (statuses[response.status] ?? 0) + 1;
      expect(response.status).toBe(503); // Membership accepted; synthesis unavailable without credentials.
    }
    results.speech.push({ language, fixedCount: fixed.length, prewarmCount: warm.length, changed, statuses,
      warmMissingFromFixed: warm.filter(line => !fixed.includes(line)) });
    expect(changed).toEqual([]);
    expect(warm.every(line => fixed.includes(line))).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });
});

afterAll(() => {
  const directory = ".agent-bus/work/dg-review-20261121";
  guard(); mkdirSync(directory, { recursive: true });
  let path = `${directory}/route-results.json`;
  for (let version = 2; existsSync(path); version++) path = `${directory}/route-results-v${version}.json`;
  guard(); writeFileSync(`${path}.tmp`, JSON.stringify(results, null, 2) + "\n");
  guard(); renameSync(`${path}.tmp`, path);
  console.log("REVIEW_RESULTS " + path);
  console.log(JSON.stringify({ shopping: results.shopping.length,
    wrongReferrals: results.shopping.filter(row => row.wrongReferral).length,
    offTopicShopping: results.shopping.filter(row => row.offTopic).length,
    medical: results.medical.length, missed: results.medical.filter(row => row.missed).length,
    contexts: results.contexts.length, normaliser: results.normaliser.length, speech: results.speech }));
});
