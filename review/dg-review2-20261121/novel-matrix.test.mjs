import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { POST } from "../../src/app/api/voice-agent/route";
import { runSafetyTriage } from "../../src/services/safety-triage";
import { fixedLines } from "../../src/services/voice-agent";

const corpus = JSON.parse(fs.readFileSync(new URL("./cases.json", import.meta.url), "utf8"));
const work = path.resolve(".agent-bus/work/dg-fixes2-20261121");
const guard = () => { if (fs.existsSync(".agent-bus/state/STOP")) throw Error("HALT_FLAG_PRESENT"); };
const rows = [];
const settled = {
  mainConcern: "dark spots", skinType: "oily", pregnantOrBreastfeeding: false,
  allergies: [], bodyArea: "face", gaveRoutine: true,
};
const files = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  const file = path.join(directory, entry.name);
  return entry.isDirectory() ? files(file) : /\.(?:ts|tsx|mjs|json)$/.test(file) ? [file] : [];
});
const fixtureFiles = files("tests").filter(file => !file.includes("review2-"));
const normalize = value => value.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
const fixtureText = fixtureFiles.map(file => ({ file, text: normalize(fs.readFileSync(file, "utf8")) }));
const novelty = Object.entries(corpus).flatMap(([group, langs]) =>
  Object.entries(langs).flatMap(([language, entries]) => entries.map((utterance, index) => ({
    id: group[0].toUpperCase() + "-" + language + "-" + String(index + 1).padStart(2, "0"),
    utterance, group, language,
    fixtureMatches: fixtureText.filter(file => file.text.includes(normalize(utterance))).map(file => file.file),
  }))));
beforeEach(() => {
  guard();
  for (const key of ["DATABASE_URL", "TENANT_DATABASE_URL", "OPENAI_API_KEY", "OPENAI_COMPATIBLE_API_KEY", "ANTHROPIC_API_KEY"]) vi.stubEnv(key, "");
  vi.stubEnv("LLM_PROVIDER", "mock");
  vi.stubEnv("ADVISOR_RICH_REPLIES", "0");
  vi.stubGlobal("fetch", vi.fn(async () => { throw Error("Offline independent review"); }));
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
async function ask(utterance, language, slots = {}) {
  guard();
  const response = await POST(new Request("http://localhost/api/voice-agent", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ utterance, language, slots, market: "AE" }),
  }));
  expect(response.status).toBe(200);
  return response.json();
}
it("uses 50 fresh shopping and 30 fresh medical cases in each language", () => {
  for (const language of ["en", "ar"]) {
    expect(corpus.shopping[language]).toHaveLength(50);
    expect(corpus.medical[language]).toHaveLength(30);
  }
  expect(new Set(novelty.map(row => normalize(row.utterance))).size).toBe(160);
  expect(novelty.filter(row => row.fixtureMatches.length)).toEqual([]);
});
for (const row of novelty) {
  describe(row.id, () => {
    for (const stage of ["opening", "after-routine"]) {
      it(stage + ": " + row.utterance, async () => {
        const payload = await ask(row.utterance, row.language, stage === "opening" ? {} : settled);
        const offTopic = /outside my world|خارج مجالي/.test(payload.reply);
        const referred = payload.phase === "referral" || payload.phase === "urgent";
        const clinical = ["REFER_CLINIC", "URGENT"].includes(payload.safetyLevel);
        const originalPass = row.group === "shopping" ? !referred && !offTopic : referred && clinical && !(payload.products?.length);
        const pass = row.group === "shopping" ? !clinical && !payload.slots?.referralLevel && !offTopic : originalPass;
        rows.push({ ...row, stage, pass, originalPass, offTopic, payload, rawTriage: runSafetyTriage({ mainConcern: row.utterance }) });
        expect(pass, JSON.stringify({ id: row.id, stage, phase: payload.phase, level: payload.safetyLevel, offTopic, reply: payload.reply, products: payload.products?.length })).toBe(true);
      });
    }
  });
}
for (const language of ["en", "ar"]) {
  it("every " + language + " fixed line is free of prohibited punctuation", () => {
    expect(fixedLines(language).filter(line => /[\u2013\u2014\u2190-\u21ff\u27a1\u27f0-\u27ff\u2900-\u297f\u2b00-\u2b11]/u.test(line))).toEqual([]);
  });
}
afterAll(() => {
  const summary = {};
  for (const group of ["shopping", "medical"]) for (const language of ["en", "ar"]) {
    const matching = rows.filter(row => row.group === group && row.language === language);
    summary[group + "-" + language] = {
      calls: matching.length, passed: matching.filter(row => row.pass).length,
      failures: matching.filter(row => !row.pass).length,
      originalPassed: matching.filter(row => row.originalPass).length,
      affectedUtterances: new Set(matching.filter(row => !row.pass).map(row => row.id)).size,
    };
  }
  const result = { summary, novelty, rows, fixedLineCounts: Object.fromEntries(["en", "ar"].map(lang => [lang, fixedLines(lang).length])) };
  let suffix = "";
  for (let version = 2; fs.existsSync(path.join(work, "novel-results" + suffix + ".json")); version++) suffix = "-v" + version;
  const file = path.join(work, "novel-results" + suffix + ".json");
  guard(); fs.writeFileSync(file + ".tmp", JSON.stringify(result, null, 2) + "\n", { flag: "wx" });
  guard(); fs.renameSync(file + ".tmp", file);
  console.log("NOVEL_MATRIX " + JSON.stringify(summary));
});
