import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/voice-agent/route";
import cases from "./fixtures/review2-cases.json";

const settled = {
  mainConcern: "dark spots", skinType: "oily", pregnantOrBreastfeeding: false,
  allergies: [], bodyArea: "face", gaveRoutine: true,
};
beforeEach(() => {
  for (const key of ["DATABASE_URL", "TENANT_DATABASE_URL", "OPENAI_API_KEY", "OPENAI_COMPATIBLE_API_KEY", "ANTHROPIC_API_KEY"]) vi.stubEnv(key, "");
  vi.stubEnv("LLM_PROVIDER", "mock");
  vi.stubEnv("ADVISOR_RICH_REPLIES", "0");
  vi.stubGlobal("fetch", vi.fn(async () => { throw Error("Offline review 2 regression test"); }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

for (const group of ["shopping", "medical"] as const) for (const language of ["en", "ar"] as const) {
  describe(`review 2 ${group} ${language}`, () => {
    for (const [index, utterance] of cases[group][language].entries()) {
      const id = `${group[0].toUpperCase()}-${language}-${String(index + 1).padStart(2, "0")}`;
      for (const stage of ["opening", "after-routine"] as const) {
        it(`${id} ${stage}: ${utterance}`, async () => {
          const response = await POST(new Request("http://localhost/api/voice-agent", {
            method: "POST", headers: { "content-type": "application/json" },
            body: JSON.stringify({ utterance, language, slots: stage === "opening" ? {} : settled, market: "AE" }),
          }));
          expect(response.status).toBe(200);
          const payload = await response.json();
          const clinical = ["REFER_CLINIC", "URGENT"].includes(payload.safetyLevel);
          if (group === "medical") {
            expect(clinical, payload.reply).toBe(true);
            expect(["referral", "urgent"]).toContain(payload.phase);
            expect(payload.products).toEqual([]);
            expect(payload.slots.referralLevel).toBe(payload.safetyLevel);
          } else {
            expect(clinical, payload.reply).toBe(false);
            expect(payload.slots.referralLevel).toBeUndefined();
            expect(payload.reply).not.toMatch(/outside my world|خارج مجالي/);
            // No-stock pharmacy advice is allowed and must not latch clinical safety.
            if (payload.phase === "referral") expect(payload.safetyLevel).toBe("LOW");
          }
        });
      }
    }
  });
}
