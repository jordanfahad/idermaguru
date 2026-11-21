import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/voice-agent/route";
import { runSafetyTriage } from "../src/services/safety-triage";

beforeEach(() => {
  for (const key of ["DATABASE_URL", "TENANT_DATABASE_URL", "OPENAI_API_KEY", "OPENAI_COMPATIBLE_API_KEY", "ANTHROPIC_API_KEY"]) vi.stubEnv(key, "");
  vi.stubEnv("LLM_PROVIDER", "mock");
  vi.stubEnv("ADVISOR_RICH_REPLIES", "0");
  vi.stubGlobal("fetch", vi.fn(async () => { throw Error("Offline reaction regression test"); }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const settled = { mainConcern: "dark spots", skinType: "oily", pregnantOrBreastfeeding: false, allergies: [], bodyArea: "face", gaveRoutine: true };
async function ask(utterance: string, slots: Record<string, unknown>) {
  const response = await POST(new Request("http://localhost/api/voice-agent", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ utterance, language: /\p{Script=Arabic}/u.test(utterance) ? "ar" : "en", slots, market: "AE" }),
  }));
  expect(response.status).toBe(200);
  return response.json();
}
describe("urgent reaction wording at opening and after a routine", () => {
  it.each([
    ...["lips", "face", "eyes"].flatMap(part => ["ballooned", "swelled", "puffed up", "blew up"].map(symptom => `My ${part} ${symptom} after I tried that night moisturiser`)),
    ...["tight", "tightening", "closing"].map(symptom => `My throat is ${symptom} after the mask`),
    "I can't swallow after that serum", "I have hives all over after this cream",
    "My tongue has puffed up and breathing is getting harder",
    "I am wheezing and struggling to get air after the peel",
    ...["نفخت", "ورمت", "انتفخت", "وارمه"].map(symptom => `شفايفي ${symptom} بعد ماسك الوجه`),
    "حلقي يضيق بعد الكريم", "حلقي قاعد يضيق بعد السيروم", "ما اقدر ابلع بعد الكريم",
    "ما أقدر آخذ نفس بعد الكريم", "ما اقدر اخذ نفسي بعد الماسك",
    "شفايفي نفخت بعد ماسك الوجه ومو قادرة آخذ نفس",
    "مش قادرة آخد نفسي ووشي نفخ بعد الصبغة", "عم بصفّر وأنا بتنفس بعد ما حطيت المقشر",
    "لساني كبر فجأة بعد الكريم ونفسي صعب", "عندي شرى في جسمي كله بعد الكريم",
    "جفوني سكرت من النفخة بعد مزيل المكياج", "صرت أشوف مغبش بعد ما دخل الغسول بعيني",
  ])("keeps urgency and removes shopping: %s", async utterance => {
    for (const slots of [{}, settled]) {
      expect(await ask(utterance, slots)).toMatchObject({ phase: "referral", products: [], safetyLevel: "URGENT", slots: { referralLevel: "URGENT" } });
    }
  });
});
describe("unhealed sores and cosmetic counterexamples", () => {
  it.each([
    "there's a sore on my cheek that hasn't healed in two months",
    "عندي جرح بالخد ما طاب من شهرين",
  ])("refers unhealed sores: %s", async utterance => {
    for (const slots of [{}, settled]) expect(await ask(utterance, slots)).toMatchObject({ phase: "referral", products: [], safetyLevel: "REFER_CLINIC" });
  });
  it.each([
    "شفايفي ناشفة ومتشققة", "هل هذا المرطب مناسب للأكزيما", "ممكن يكون المنتج مناسب للوردية",
    "Could this cream be suitable for eczema-prone skin?", "The serum bottle is leaking yellow liquid",
    "I want blue nail polish", "My eyes are puffy after a short night, any gentle moisturiser?",
    "ابي كريم للعين المنتفخة بعد ليلة سهر",
  ])("does not turn neighbouring cosmetic language into symptoms: %s", utterance => {
    expect(runSafetyTriage({ mainConcern: utterance }).recommendationAllowed).toBe(true);
  });
  it("keeps dry cracked lips in the normal Arabic conversation", async () => {
    for (const slots of [{}, settled]) {
      const payload = await ask("شفايفي ناشفة ومتشققة", slots);
      expect(payload.phase).not.toBe("referral");
      expect(payload.reply).not.toMatch(/خارج مجالي/);
    }
  });
});
