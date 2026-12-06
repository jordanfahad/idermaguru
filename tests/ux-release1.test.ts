import { afterEach, describe, expect, it, vi } from "vitest";
import { routineCardCopy } from "../src/services/routine-copy";
import { namesSkinType } from "../src/services/body-area";
import { POST } from "../src/app/api/voice-agent/route";
import { POST as log } from "../src/app/api/voice-agent/client-log/route";

afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });
const ask = async (utterance: string, slots: Record<string, unknown>, language = "en") => {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
  return (await POST(new Request("http://localhost/api/voice-agent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ utterance, slots, language }) }))).json();
};

describe("release 1 shopper followups", () => {
  it("reads definite Arabic skin types", () => {
    expect(namesSkinType("للبشرة الدهنية")).toBe(true);
    expect(namesSkinType("بشرتي جافة")).toBe(true);
  });
  it.each(["it changes with the weather", "والله ما أدري"])("accepts uncertainty without spending the tangent allowance: %s", async utterance => {
    const result = await ask(utterance, { mainConcern: "dry face", bodyArea: "face", askedSkinType: true, offTopic: 1 });
    expect(result.slots.skinTypeUnknown).toBe(true);
    expect(result.slots.offTopic ?? 0).toBeLessThanOrEqual(1);
    expect(result.reply).not.toMatch(/outside my world|خارج مجالي/);
  });
  it.each(["en", "ar"])("answers usage while keeping displayed product IDs in %s", async language => {
    let first = await ask("I have dark spots and dull skin", {}, language);
    for (const line of ["combination", "no", "no"]) first = await ask(line, first.slots, language);
    expect(first.products.length).toBeGreaterThan(0);
    const item = first.products[0];
    const result = await ask(language === "ar" ? `كيف أستخدم ${item.name}؟` : `How often should I use ${item.name}?`, first.slots, language);
    expect(result.slots.lastRoutine).toEqual(first.slots.lastRoutine);
    expect(result.products).toEqual([]);
    expect(result.reply).toContain(item.name);
    expect(result.reply).toMatch(/label|العبوة/);
  });
  it("retains every warning and puts clinician advice first in Arabic", () => {
    const card = routineCardCopy({ step: "moisturizer", slot: "moisturiser", reason: "Your moisturizer step.", expectedResults: "Hydration within days.", cautions: ["Patch test before first use.", "Stop use if severe irritation occurs.", "Ask a clinician before using while pregnant or breastfeeding."] }, "ar");
    expect(card.cautions).toHaveLength(3);
    expect(card.cautions[0]).toContain("الطبيب");
    for (const line of [card.slot, card.reason, card.expectedResults, ...card.cautions]) {
      expect(line).toMatch(/[\u0600-\u06ff]/);
      expect(line).not.toMatch(/[a-z]|[\u2013\u2014\u2190-\u21ff]/i);
    }
  });
  it("logs numeric transcription failure facts only", async () => {
    vi.spyOn(console, "log").mockImplementation(() => {});
    await log(new Request("http://localhost/api/voice-agent/client-log", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ event: "transcribe-failed", detail: { status: 502, bytes: 2048, ms: 123, ios: true, text: "private words" } }) }));
    expect(console.log).toHaveBeenCalledExactlyOnceWith("[voice-client]", "transcribe-failed", '{"status":502,"bytes":2048,"ms":123}');
  });
});
