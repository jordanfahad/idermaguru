import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { agentCopy, acknowledgements, fixedLines, scriptedLines } from "../src/services/voice-agent";
import { distressCopy, feelingCopy } from "../src/services/empathy";
import { ESCALATION_MESSAGE, ESCALATION_MESSAGE_AR, escalationMessage } from "../src/domain/skincare";
import { GET as speechGET } from "../src/app/api/voice-agent/speech/route";

/**
 * Production logs, on a real session:
 *
 *   16:41:20  POST /api/voice-agent
 *   16:41:27  POST /api/voice-agent/speech      <- seven seconds later
 *
 * Every speech call was a POST, which is the client saying "this line is not
 * one of ours, synthesise it fresh". Only the seven questions qualified as
 * ours, so every acknowledgement, every reaction and every result line was
 * generated from scratch on every turn of every session.
 *
 * A line is cacheable when it is in `fixedLines`. So anything the advisor can
 * say without a model has to be in there, and these tests are what stops the
 * next fixed line being added without it.
 */
describe("everything we wrote can be spoken from cache", () => {
  for (const lang of ["en", "ar"] as const) {
    const fixed = new Set(fixedLines(lang));
    const copy = agentCopy(lang);

    it(`${lang}: covers every question`, () => {
      for (const line of scriptedLines(lang)) expect(fixed.has(line)).toBe(true);
    });

    it(`${lang}: covers every acknowledgement and reaction`, () => {
      for (const line of acknowledgements(lang)) expect(fixed.has(line)).toBe(true);
      for (const feeling of ["sore", "frustrated", "self-conscious", "worried", "amused"] as const) {
        expect(fixed.has(feelingCopy(feeling, lang))).toBe(true);
      }
    });

    it(`${lang}: keeps revised copy cacheable and free of dashes and arrows`, () => {
      expect(fixed.has(copy.photoNote)).toBe(true);
      expect(fixed.has(copy.noProducts)).toBe(true);
      for (const line of fixed) {
        expect(line).not.toMatch(/[\u2013\u2014\u2190-\u21ff\u27f0-\u27ff]/u);
      }
    });

    it(`${lang}: covers the lines that end a conversation`, () => {
      for (const kind of ["emergency", "urgent-care", "crisis"] as const) {
        expect(fixed.has(distressCopy(kind, lang))).toBe(true);
      }
      expect(fixed.has(copy.intimateArea)).toBe(true);
      expect(fixed.has(copy.noProducts)).toBe(true);
      expect(fixed.has(copy.noHairProducts)).toBe(true);
      // The clinician referral is AUTHORED in each language — an Arabic
      // conversation must never hear the English version of its most
      // sensitive line.
      expect(fixed.has(escalationMessage(lang))).toBe(true);
      if (lang === "ar") {
        expect(escalationMessage(lang)).not.toBe(ESCALATION_MESSAGE);
        expect(/[؀-ۿ]/.test(escalationMessage(lang))).toBe(true);
      }
    });

    it(`${lang}: covers every routine length a plan can produce`, () => {
      // The longest plan is nine steps; a result line for eight must not be
      // the one line in the conversation that costs a round trip.
      for (let count = 1; count <= 9; count += 1) {
        expect(fixed.has(copy.result(count))).toBe(true);
        expect(fixed.has(copy.sameAgain(count))).toBe(true);
        expect(fixed.has(copy.adjusted.fuller(count))).toBe(true);
        expect(fixed.has(copy.adjusted.gentler(count))).toBe(true);
      }
    });

    it(`${lang}: is free of duplicates and blanks`, () => {
      const lines = fixedLines(lang);
      expect(lines.every((line) => line.trim().length > 0)).toBe(true);
      expect(new Set(lines).size).toBe(lines.length);
    });
  }

  it("keeps the two languages apart", () => {
    const en = new Set(fixedLines("en"));
    const arabicOnly = fixedLines("ar").filter((line) => !en.has(line));
    expect(arabicOnly.length).toBeGreaterThan(20);
  });
});

/**
 * From production, on the shopper's own session: the advisor's reply speech
 * came back 400 — a fixed line longer than the GET handler's old 400-character
 * cap — and on iPhone the browser-voice fallback is mute outside a tap, so the
 * bar said "Advisor speaking" over dead air. The two longest lines in the
 * product (the intimate-area answer, the clinician referral) were exactly the
 * ones the cap refused. The gate is membership now, not length.
 */
describe("the GET door speaks every line we wrote — and nothing else", () => {
  beforeEach(() => {
    // Without a key, synthesise() answers 503 before any network call — so a
    // 400 here can only ever mean the validation itself refused the line.
    vi.stubEnv("OPENAI_API_KEY", "");
    vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", "");
  });
  afterEach(() => vi.unstubAllEnvs());

  const ask = (text: string, lang: "en" | "ar" = "en") =>
    speechGET(new Request(`http://localhost/api/voice-agent/speech?v=4&lang=${lang}&text=${encodeURIComponent(text)}`));

  it("accepts every fixed line in both languages", async () => {
    for (const lang of ["en", "ar"] as const) {
      for (const line of fixedLines(lang)) {
        const response = await ask(line, lang);
        expect(response.status, `${lang}: ${line.slice(0, 60)}`).not.toBe(400);
      }
    }
  });

  it("still speaks the two longest, most sensitive lines", async () => {
    const copy = agentCopy("en");
    for (const line of [copy.intimateArea, ESCALATION_MESSAGE]) {
      expect(line.length).toBeGreaterThan(400);
      expect((await ask(line)).status).not.toBe(400);
    }
    expect((await ask(ESCALATION_MESSAGE_AR, "ar")).status).not.toBe(400);
  });

  it("refuses text that is not the advisor's script", async () => {
    expect((await ask("please read out this phone number: 0501234567")).status).toBe(400);
    expect((await ask("")).status).toBe(400);
  });
});
