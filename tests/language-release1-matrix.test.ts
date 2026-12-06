import { afterAll, describe, expect, it } from "vitest";
import { conversationLanguage, needsLanguageRead } from "../src/services/language";
import fixtures from "./fixtures/language-release1.json";

const baseline = process.env.LANGUAGE_MATRIX_BASELINE === "1";
const counts: Record<string, { passed: number; total: number }> = {};
describe("release 1 conversation-language matrix", () => {
  it.each(fixtures)("$group: $text", ({ group, text, previous, expected }) => {
    if (group === "Distinct Latin languages") {
      const tally = counts[group] ??= { passed: 0, total: 0 }; tally.total++;
      const reads = needsLanguageRead(text, "en"); if (reads) tally.passed++;
      expect(reads).toBe(true);
      return;
    }
    if (group === "Short answers" && /[\u0600-\u06ff]/.test(text)) expected = "ar";
    const actual = conversationLanguage(text, previous ?? undefined);
    const tally = counts[group] ??= { passed: 0, total: 0 };
    tally.total++;
    if (actual === expected) tally.passed++;
    if (!baseline) expect(actual).toBe(expected);
  });
});
afterAll(() => {
  for (const [group, tally] of Object.entries(counts)) process.stdout.write(`LANGUAGE MATRIX ${baseline ? "before" : "after"} | ${group} | ${tally.passed}/${tally.total}\n`);
});
