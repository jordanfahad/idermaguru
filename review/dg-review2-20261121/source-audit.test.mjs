import { it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import ts from "typescript";
import * as skincare from "../../src/domain/skincare";
import * as keywords from "../../src/data/search-keywords";
import * as audience from "../../src/services/audience";
import * as empathy from "../../src/services/empathy";
import * as area from "../../src/services/body-area";
import * as text from "../../src/services/text";
import * as safety from "../../src/services/safety-triage";
import * as voice from "../../src/services/voice-agent";

const guard = () => { if (fs.existsSync(".agent-bus/state/STOP")) throw Error("HALT_FLAG_PRESENT"); };
const root = path.resolve(".");
const work = path.join(root, ".agent-bus/work/dg-review2-20261121");
const git = (...args) => execFileSync("git", args, { cwd: root, encoding: "utf8" });
const corpus = JSON.parse(fs.readFileSync(new URL("./cases.json", import.meta.url), "utf8"));
const moduleMap = {
  "@/domain/skincare": skincare, "@/data/search-keywords": keywords, "@/services/audience": audience,
  "./empathy": empathy, "./body-area": area, "./audience": audience, "./text": text,
};
function historical(ref, file) {
  const source = git("show", ref + ":" + file);
  const js = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const exported = {};
  new Function("require", "exports", js)(name => {
    if (!(name in moduleMap)) throw Error("Unexpected import " + name);
    return moduleMap[name];
  }, exported);
  return exported;
}
function literals(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, file.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const found = [];
  function walk(node) {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) || ts.isJsxText(node)) {
      found.push({ line: tree.getLineAndCharacterOfPosition(node.getStart(tree)).line + 1, text: node.text });
    }
    ts.forEachChild(node, walk);
  }
  walk(tree);
  return found;
}
it("records historical triage, shopping classifiers and changed customer strings", () => {
  guard();
  const refs = ["main", "codex/dg-safety-ar-20261121"];
  const histories = refs.map(ref => ({ ref, safety: historical(ref, "src/services/safety-triage.ts"), voice: historical(ref, "src/services/voice-agent.ts") }));
  const rows = [];
  for (const [group, langs] of Object.entries(corpus)) for (const [language, entries] of Object.entries(langs)) entries.forEach((utterance, index) => {
    const versions = [...histories, { ref: "4323dd7", safety, voice }].map(version => ({
      ref: version.ref, triage: version.safety.runSafetyTriage({ mainConcern: utterance }).level,
      openingClass: version.voice.classifyOpening(utterance), laterClass: version.voice.classifyAside(utterance),
    }));
    rows.push({ id: group[0].toUpperCase() + "-" + language + "-" + String(index + 1).padStart(2, "0"), utterance, versions });
  });
  const files = git("diff", "--name-only", "main..4323dd7", "--", "src").trim().split(/\r?\n/);
  const scans = files.filter(file => fs.existsSync(file)).map(file => {
    const source = fs.readFileSync(file, "utf8");
    const current = literals(file, source);
    let previous = [];
    try { previous = literals(file, git("show", "main:" + file)); } catch { /* new source file */ }
    return {
      file,
      punctuation: current.filter(line => /[\u2013\u2014\u2190-\u21ff\u27a1\u27f0-\u27ff\u2900-\u297f\u2b00-\u2b11]/u.test(line.text)),
      medicalWording: current.filter(line => /\b(?:consultation|diagnosis|medical|prescription|treatment|doctor|pharmacist|dermatolog)\w*\b|استشار|تشخيص|علاج|طبيب|صيدلي/u.test(line.text)),
      changedArabic: current.filter(line => /[\u0600-\u06ff]/u.test(line.text) && !previous.some(old => old.text === line.text)),
    };
  });
  const data = { rows, scans, fixedLines: { en: voice.fixedLines("en"), ar: voice.fixedLines("ar") },
    unchangedMarketFiles: git("diff", "--name-only", "main..4323dd7", "--", "src/lib/cicabelle-market.ts", "src/services/cicabelle-market.ts", "src/app/api/cart/cicabelle", "src/data/cicabelle-noship-handles.json"),
    consentDiff: git("diff", "--unified=0", "main..4323dd7", "--", "src/components/concierge-consultation.tsx") };
  let suffix = "";
  for (let n = 2; fs.existsSync(path.join(work, "source-audit" + suffix + ".json")); n++) suffix = "-v" + n;
  const file = path.join(work, "source-audit" + suffix + ".json");
  guard(); fs.writeFileSync(file + ".tmp", JSON.stringify(data, null, 2) + "\n", { flag: "wx" });
  guard(); fs.renameSync(file + ".tmp", file);
  expect(rows).toHaveLength(160);
  console.log("SOURCE_AUDIT " + JSON.stringify({ comparedUtterances: rows.length, scannedFiles: scans.length, changedArabicLiterals: scans.reduce((n, row) => n + row.changedArabic.length, 0), punctuationLiterals: scans.reduce((n, row) => n + row.punctuation.length, 0) }));
});
