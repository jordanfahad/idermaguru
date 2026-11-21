import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/voice-agent/route";
import { ESCALATION_MESSAGE, ESCALATION_MESSAGE_AR } from "../src/domain/skincare";
import { distressCopy } from "../src/services/empathy";
import { arabicReferrals, arabicShopping, arabicUrgent, englishReferrals, englishShopping } from "./fixtures/medical-safety";

beforeEach(() => {
  vi.stubEnv("LLM_PROVIDER", "mock");
  vi.stubEnv("DATABASE_URL", "");
  vi.stubEnv("TENANT_DATABASE_URL", "");
  vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

async function ask(utterance: string, context: Record<string, unknown> = {}) {
  const response = await POST(new Request("http://localhost/api/voice-agent", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ utterance, slots: {}, ...context }),
  }));
  expect(response.status).toBe(200);
  return response.json();
}

describe("medical safety before conversation routing", () => {
  it.each(englishReferrals)("uses the English referral before the questionnaire: %s", async (utterance) => {
    expect(await ask(utterance)).toMatchObject({
      phase: "referral", safetyLevel: "REFER_CLINIC", products: [], language: "en", reply: ESCALATION_MESSAGE,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(englishShopping)("keeps English cosmetic shopping available: %s", async (utterance) => {
    expect((await ask(utterance)).phase).not.toBe("referral");
  });

  it.each(arabicReferrals)("uses the authored Arabic referral: %s", async (utterance) => {
    expect(await ask(utterance)).toMatchObject({
      phase: "referral", safetyLevel: "REFER_CLINIC", products: [], language: "ar", reply: ESCALATION_MESSAGE_AR,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(arabicUrgent)("uses the authored Arabic urgent copy: %s", async (utterance) => {
    expect(await ask(utterance)).toMatchObject({
      phase: "referral", safetyLevel: "URGENT", products: [], language: "ar", reply: distressCopy("emergency", "ar"),
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(arabicShopping)("does not refer a cosmetic concern: %s", async (utterance) => {
    expect((await ask(utterance)).phase).not.toBe("referral");
  });

  const contexts = [
    {},
    { slots: { mainConcern: "dark spots", askedSkinType: true } },
    { slots: { mainConcern: "dark spots", skinType: "oily", askedPregnancy: true } },
    { slots: { mainConcern: "dark spots", gaveRoutine: true, allergies: [], pregnantOrBreastfeeding: false, skinType: "oily" } },
    ...["about", "actives", "suits"].map(ask => ({ ask, product: "unknown-product" })),
  ];
  it.each(contexts)("cannot bypass raw triage through %j", async (context) => {
    for (const [utterance, language, reply] of [
      ["شامة تغير لونها", "ar", ESCALATION_MESSAGE_AR],
      ["a mole changed shape and bleeds", "en", ESCALATION_MESSAGE],
      ["ضيق تنفس", "ar", distressCopy("emergency", "ar")],
      ["severe pain", "en", distressCopy("emergency", "en")],
    ]) {
      expect(await ask(utterance, context)).toMatchObject({ phase: "referral", language, reply, products: [] });
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps the stored red flag ahead of product actions", async () => {
    expect(await ask("What's it good for?", { ask: "about", slots: { mainConcern: "a mole changed shape" } }))
      .toMatchObject({ phase: "referral", products: [], reply: ESCALATION_MESSAGE });
  });

  it("prioritises a new urgent symptom over the child referral", async () => {
    expect(await ask("ضيق تنفس", { slots: { ageYears: 12 } }))
      .toMatchObject({ phase: "referral", products: [], safetyLevel: "URGENT", reply: distressCopy("emergency", "ar") });
  });

  it("does not downgrade urgent triage to an injury referral", async () => {
    expect(await ask("I have a broken arm and severe pain"))
      .toMatchObject({ phase: "referral", products: [], safetyLevel: "URGENT", reply: distressCopy("emergency", "en") });
  });
});
