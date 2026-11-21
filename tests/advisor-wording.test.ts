import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ADVISOR_WORDING_RULES, normaliseAdvisorText } from "../src/services/advisor-wording";
import { fixedLines } from "../src/services/voice-agent";
import * as providers from "../src/services/llm/provider";
import { POST as turn } from "../src/app/api/voice-agent/route";
import { POST as speech } from "../src/app/api/voice-agent/speech/route";

describe("advisor punctuation", () => {
  it.each([
    ["Cleanse \u2014 moisturise \u2013 protect \u2192 repeat \u2190 gently", "Cleanse, moisturise, protect, repeat, gently"],
    ["Cleanse\u2014moisturise\u2013protect", "Cleanse, moisturise, protect"],
    ["Use a moisturiser, \u2014 then sunscreen.", "Use a moisturiser, then sunscreen."],
    ["Patch test. \u2014 Ask a doctor if unsure.", "Patch test. Ask a doctor if unsure."],
    ["Gentle care \u2192. Ask a pharmacist.", "Gentle care. Ask a pharmacist."],
    ["غسول \u2014 مرطب \u2190 واقي شمس", "غسول، مرطب، واقي شمس"],
    ["جرّبه أولاً، \u2013 ثم اسأل صيدلياً.", "جرّبه أولاً، ثم اسأل صيدلياً."],
    ["هل يناسبني؟ \u2014 اسأل طبيباً.", "هل يناسبني؟ اسأل طبيباً."],
    ["\u2192 مرحباً \u2190", "مرحباً"],
    ["A \u27a1\ufe0f B", "A, B"],
    ["  Fine..  Ask a doctor!!  ", "Fine. Ask a doctor!"],
    ["KWD 1.250, SPF 50 and 2-3 weeks.\nAsk a doctor.", "KWD 1.250, SPF 50 and 2-3 weeks.\nAsk a doctor."],
  ])("cleans %s", (input, expected) => {
    expect(normaliseAdvisorText(input)).toBe(expected);
    expect(normaliseAdvisorText(expected)).toBe(expected);
  });

  it.each([
    "Wait... then rinse.", "انتظر… ثم اغسل.", "Wait.... then rinse.",
    "http://[::1]:3000/skin", "https://shop.example/a/../b", "www.example.com/a/../b",
    "ftp://files.example.com/a/../b", "//shop.example.com/a/../b", "mailto:skin@example.com",
    "https://shop.example/products/serum?q=a::b&path=../c",
    "https://shop.example/a\u2014b/\u2192?q=...", "https://shop.example/path:",
    "At 10:30, use 2.5% in a 1:2 ratio.",
  ])("preserves syntax: %s", input => {
    expect(normaliseAdvisorText(input)).toBe(input);
    expect(normaliseAdvisorText(normaliseAdvisorText(input))).toBe(input);
  });
  it("still cleans prose around a protected URL and ellipsis", () => {
    expect(normaliseAdvisorText("See \u2014 https://shop.example/a/../b then wait... \u2192 rinse."))
      .toBe("See, https://shop.example/a/../b then wait..., rinse.");
  });

  it.each(["en", "ar"] as const)("leaves every %s cache key unchanged", (lang) => {
    for (const line of fixedLines(lang)) expect(normaliseAdvisorText(line)).toBe(line);
  });
});

describe("model text at the output boundaries", () => {
  beforeEach(() => {
    vi.stubEnv("LLM_PROVIDER", "mock");
    vi.stubEnv("DATABASE_URL", "");
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("Network disabled in test"); }));
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("cleans a model translation before returning it to the shopper", async () => {
    const translated = "Bonjour \u2014 soin de la peau.";
    vi.spyOn(providers, "getLLMProvider").mockReturnValue({
      id: "unit-test",
      generateAssistantMessage: vi.fn(async () => translated),
    } as unknown as providers.LLMProvider);
    const response = await turn(new Request("http://localhost/api/voice-agent", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ utterance: "", language: "fr" }),
    }));
    expect(response.status).toBe(200);
    expect((await response.json()).reply).toBe("Bonjour, soin de la peau.");
  });

  it.each(["en", "ar"] as const)("cleans %s text before TTS and includes the wording rules", async (language) => {
    vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", "unit-test-placeholder");
    vi.stubEnv("OPENAI_TTS_INSTRUCTIONS", "Speak naturally.");
    const upstream = vi.fn(async () => new Response(new Uint8Array([1, 2, 3])));
    vi.stubGlobal("fetch", upstream);
    const text = language === "ar" ? "مرطب \u2014 ثم واقي شمس." : "Moisturiser \u2014 then sunscreen.";
    const response = await speech(new Request("http://localhost/api/voice-agent/speech", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text, language }),
    }));
    expect(response.status).toBe(200);
    expect(upstream).toHaveBeenCalledOnce();
    const request = (upstream.mock.calls[0] as unknown as [string, RequestInit])[1];
    const body = JSON.parse(String(request.body));
    expect(body.input).toBe(normaliseAdvisorText(text));
    expect(body.instructions).toContain(ADVISOR_WORDING_RULES);
    expect(body.instructions).toContain("Speak naturally.");
    await response.arrayBuffer();
  });
});
