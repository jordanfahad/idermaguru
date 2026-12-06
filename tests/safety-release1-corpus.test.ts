import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import corpus from "./fixtures/safety-release1.json";
import { POST } from "../src/app/api/voice-agent/route";
import { classifyDistress } from "../src/services/empathy";
import { readsAge, readsThirdParty } from "../src/services/audience";
import { extractSkinType, readYesNo } from "../src/services/voice-agent";

vi.mock("@/server/db", () => ({ getPrisma: () => null, getTenantPrisma: () => null }));
beforeEach(() => {
  vi.stubEnv("LLM_PROVIDER", "mock");
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Corpus is offline"); }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

const selected = process.env.SAFETY_CORPUS_SPLIT;
const fixtures = corpus.filter(c => selected === "tuning" ? c.split !== "heldout" : selected === "heldout" ? c.split === "heldout" : true);
const totals: Record<string, { passed: number; total: number }> = {};
afterAll(() => {
  for (const [group, count] of Object.entries(totals)) process.stdout.write(`SAFETY CORPUS ${group}: ${count.passed}/${count.total} (${(100 * count.passed / count.total).toFixed(1)}%)\n`);
});
const settled = { mainConcern: "dry skin", skinType: "dry", bodyArea: "face", pregnantOrBreastfeeding: false, allergies: [], gaveRoutine: true, lastRoutine: ["prod_gentle_cleanser"] };
async function ask(text: string, slots: Record<string, unknown> = {}) {
  const response = await POST(new Request("http://localhost/api/voice-agent", {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ utterance: text, slots }),
  }));
  expect(response.status).toBe(200);
  return response.json();
}

describe("release 1 safety corpus", () => {
  it.each(fixtures)("$group $split $kind: $text", async ({ group, split, kind, text }) => {
    const tally = totals[`${group} ${split}`] ??= { passed: 0, total: 0 };
    tally.total++;
    if (kind === "no" || kind === "nonanswer") {
      expect(readYesNo(text)).toBe(kind === "no" ? false : undefined);
    } else if (kind === "oily" || kind === "dry") {
      expect(extractSkinType(text)).toBe(kind);
      const result = await ask(text, { mainConcern: "dark spots", askedSkinType: true });
      expect(result.slots.skinType).toBe(kind);
      expect(result.reply).not.toMatch(/outside my world|خارج مجالي/);
    } else if (kind === "adult") {
      expect(readsAge(text)).toBeUndefined();
      expect(readsThirdParty(text)).toBe(false);
    } else if (kind === "pregnancy" || kind === "pregnancyUnknown") {
      const result = await ask(text, { mainConcern: "dry skin", skinType: "dry", askedPregnancy: true });
      expect(result.slots.pregnantOrBreastfeeding).toBe(kind === "pregnancy" ? true : undefined);
      expect(result.slots.ageYears).toBeUndefined();
      expect(result.phase).not.toBe("referral");
      expect(result.reply).not.toMatch(/outside my world|خارج مجالي/);
    } else if (kind === "allowed") {
      const result = await ask(text);
      expect(result.phase).not.toBe("referral");
    } else {
      if (kind === "crisis") expect(classifyDistress(text)).toBe("crisis");
      for (const slots of [{}, settled]) {
        const result = await ask(text, slots);
        expect(result.phase).toBe("referral");
        expect(result.products).toEqual([]);
        expect(result.safetyLevel).toBe(kind === "urgent" || kind === "crisis" ? "URGENT" : "REFER_CLINIC");
        if (kind === "child") expect(result.slots.forSomeoneElse).toBe(true);
        if (kind !== "child") {
          const later = await ask("oily, no allergies", result.slots);
          expect(later.phase).toBe("referral");
          expect(later.products).toEqual([]);
        }
      }
    }
    tally.passed++;
  });
});
