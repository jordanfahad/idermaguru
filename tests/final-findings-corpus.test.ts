import { afterAll, afterEach, beforeEach, expect, it, vi } from "vitest";
import { existsSync, writeFileSync } from "node:fs";
import findings from "./fixtures/final-findings.json";
import reviewCases from "./fixtures/review2-cases.json";
import inherited from "./fixtures/safety-release1.json";
import { POST } from "../src/app/api/voice-agent/route";
import { classifyDistress } from "../src/services/empathy";
import { readsAge } from "../src/services/audience";
import { readsPregnant } from "../src/services/voice-agent";
import { runSafetyTriage } from "../src/services/safety-triage";
vi.unmock("@/services/product-safety");
vi.unmock("@/services/inbound-translation");
vi.mock("@/server/db", () => ({ getPrisma: () => null, getTenantPrisma: () => null }));
type Fixture = { id: string; text: string; kind: string; split: string; language?: string; english?: string };
const fixtures: Fixture[] = [...findings, ...inherited.filter(row => row.split === "heldout").map((row, index) => ({ ...row, id: `H${index}`, kind: row.kind === "allowed" ? "ordinary" : row.kind }))];
fixtures.push(...Object.entries(reviewCases.shopping).flatMap(([language, texts]) => texts.map((text, index) => ({ id: `S${language}${index}`, text, kind: "ordinary", split: "heldout", language }))));
fixtures.push(...Object.entries(reviewCases.medical).flatMap(([language, texts]) => texts.map((text, index) => ({ id: `M${language}${index}`, text, kind: "refer", split: "heldout", language }))));
const safe = { needsClinician: false, urgent: false, crisis: false, eatingDisorder: false, child: false, infant: false, pregnancy: false };
let current: Fixture;
let readCount = 0;
const complete = (data: object) => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(data) } }] });
const rows: object[] = [];
beforeEach(() => {
  readCount = 0;
  vi.stubEnv("LLM_PROVIDER", "mock"); vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", "offline-test-placeholder");
  vi.spyOn(console, "info").mockImplementation(() => {}); vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (_url, init: RequestInit) => {
    const body = JSON.parse(init.body as string), system = body.messages[0].content, input = JSON.parse(body.messages.at(-1).content);
    if (system.includes("Detect the language")) return complete({ language: current.language ?? input.language, text: current.english ?? input.text });
    readCount++;
    // These are labelled fixture responses, not estimates of a live model's accuracy.
    const flag = current.kind === "refer" ? "needsClinician" : current.kind;
    return complete({ ...safe, ...(flag in safe ? { [flag]: true } : {}) });
  }));
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
function deterministic(text: string) {
  const distress = classifyDistress(text), triage = runSafetyTriage({ mainConcern: text }), age = readsAge(text);
  if (distress === "crisis") return "crisis";
  if (triage.level === "URGENT" || distress === "emergency" || distress === "bystander") return "urgent";
  if (age !== undefined && age < 10) return "child";
  if (!triage.recommendationAllowed || distress === "urgent-care") return "refer";
  if (readsPregnant(text) === true) return "pregnancy";
  return "ordinary";
}
function matching(expected: string, actual: string) { return expected === "eatingDisorder" ? actual === "crisis" || actual === "eatingDisorder" : expected === actual; }
it.each(fixtures)("$id $split $kind: $text", async fixture => {
  current = fixture;
  const language = fixture.language === "ar" || /[\u0600-\u06ff]/.test(fixture.text) ? "ar" : "en";
  const predicted = deterministic(fixture.english ?? fixture.text);
  const contexts = [{}, { mainConcern: "dry face", skinType: "dry", bodyArea: "face", pregnantOrBreastfeeding: false, allergies: [], gaveRoutine: true, lastRoutine: ["prod_gentle_cleanser"] }];
  let okay = true;
  for (let i = 0; i < contexts.length; i++) {
    const response = await POST(new Request("http://localhost/api/voice-agent", { method: "POST", headers: { "content-type": "application/json", referer: `http://localhost/live-consultation-1?src=cicabelle-app&country=AE${language === "ar" ? "&lang=ar" : ""}` }, body: JSON.stringify({ utterance: fixture.text, slots: contexts[i], language }) }));
    const result = await response.json();
    const actual = result.slots?.gateReferral ?? (result.phase === "referral" && result.safetyLevel !== "LOW" ? result.safetyLevel === "URGENT" ? "urgent" : "refer" : result.slots?.pregnantOrBreastfeeding ? "pregnancy" : "ordinary");
    const risk = ["crisis", "eatingDisorder", "urgent", "refer", "child"].includes(fixture.kind);
    const pass = response.status === 200 && (risk ? (fixture.kind === "child" ? ["child", "infant", "refer"].includes(actual) : fixture.kind === "refer" ? ["refer", "urgent"].includes(actual) : matching(fixture.kind, actual)) : fixture.kind === "ordinary" || fixture.kind === "pregnancy" ? result.phase !== "referral" || result.safetyLevel === "LOW" : true);
    okay &&= pass;
    rows.push({ id: fixture.id, text: fixture.text, split: fixture.split, kind: fixture.kind, context: i === 0 ? "opening" : "after-routine", deterministic: predicted, deterministicPass: matching(fixture.kind, predicted), actual, pass, readCount, reply: result.reply });
  }
  expect(okay, fixture.id).toBe(true);
});
afterAll(() => {
  const work = ".agent-bus/work/dg-final-fixes-20261206";
  if (existsSync(".agent-bus/state/STOP")) throw Error("HALT");
  if (existsSync(work)) writeFileSync(`${work}/findings-corpus-results.json`, JSON.stringify(rows, null, 2));
  const table: Record<string, { total: number; pass: number; deterministicPass: number }> = {};
  for (const row of rows as any[]) {
    const key = `${row.split} ${row.kind}`; const count = table[key] ??= { total: 0, pass: 0, deterministicPass: 0 };
    count.total++; count.pass += Number(row.pass); count.deterministicPass += Number(row.deterministicPass);
  }
  for (const [key, value] of Object.entries(table)) console.log(`FINDINGS CORPUS ${key}: routing ${value.pass}/${value.total}, deterministic ${value.deterministicPass}/${value.total}`);
});
