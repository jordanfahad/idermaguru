import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/voice-agent/route";

beforeEach(() => { vi.stubGlobal("fetch", async () => { throw new Error("offline"); }); });
afterEach(() => { vi.unstubAllGlobals(); });

async function replyLanguage(utterance: string, language: string) {
  const response = await POST(new Request("http://localhost/api/voice-agent", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ utterance, language, slots: {} }),
  }));
  expect(response.status).toBe(200);
  return (await response.json()).language;
}

describe("conversation language continuity", () => {
  it.each(["CeraVe", "La Roche-Posay", "50 ml", "25", "ok", "dry skin", "La Roche Posay Toleriane Hydrating Cleanser", "My Clarins Re-Boost Moisturizer", "I'm From Rice Toner", "IS Clinical Cleansing Complex"])(
    "keeps Arabic after %s", async (text) => {
      expect(await replyLanguage(text, "ar")).toBe("ar");
    },
  );
  it("switches the reply to English for an English sentence", async () => {
    expect(await replyLanguage("Can I use this cleanser every day?", "ar")).toBe("en");
  });
  it("switches the reply to Arabic for an Arabic sentence", async () => {
    expect(await replyLanguage("هل هذا الغسول مناسب لبشرتي؟", "en")).toBe("ar");
  });
  it.each(["نعم", "بشرة جافة", "لاروش بوزيه توليريان غسول"])(
    "keeps English after a short answer or product name: %s", async (text) => {
      expect(await replyLanguage(text, "en")).toBe("en");
    },
  );
});
