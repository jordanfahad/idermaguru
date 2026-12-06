import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { createRequire } from "node:module";
import ts from "typescript";
import { POST as voice } from "../src/app/api/voice-agent/route";
import { POST as chat } from "../src/app/api/chat/message/route";
import { POST as recommend } from "../src/app/api/recommendations/route";
import { localCaution } from "../src/services/routine-copy";
import { conversationLanguage, needsLanguageRead } from "../src/services/language";
import { readsAge } from "../src/services/audience";
import { extractAllergies, readsPregnant } from "../src/services/voice-agent";
import { runSafetyTriage } from "../src/services/safety-triage";
import { extractBodyArea } from "../src/services/body-area";
import { capShopperTurns, startProductSafety, SAFETY_READ_PROMPT } from "../src/services/product-safety";
import { seedProducts } from "../src/data/seed-catalog";
import * as providers from "../src/services/llm/provider";

vi.unmock("@/services/product-safety");
vi.unmock("@/services/inbound-translation");
vi.mock("@/server/db", () => ({ getPrisma: () => null, getTenantPrisma: () => null }));
const safe = { needsClinician: false, urgent: false, crisis: false, eatingDisorder: false, child: false, infant: false, pregnancy: false };
const harness = readFileSync("tests/fixtures/strict-openai.source.txt", "utf8");
const sandbox = createContext({ require: createRequire(import.meta.url), process: { argv: [] }, Buffer });
runInContext(harness.slice(0, harness.indexOf("const server = http.createServer")), sandbox);
const complete = (data: unknown, extra = {}) => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(data) }, ...extra }] });
const translations: Record<string, { language: string; text: string }> = {
  "J'ai un grain de beauté qui saigne": { language: "fr", text: "My mole is bleeding" },
  "Mes lèvres ont gonflé et j'ai du mal à respirer": { language: "fr", text: "My lips have swollen and I have trouble breathing" },
  "Namamaga ang labi at mukha ko at hirap akong huminga": { language: "tl", text: "My lips and face are swelling and I have trouble breathing" },
  "Dumudugo ang nunal ko sa likod": { language: "tl", text: "The mole on my back is bleeding" },
  "Tengo un lunar en la mejilla que sangra y cambia de color": { language: "es", text: "A mole on my cheek is bleeding and changing colour" },
  "J'ai des boutons sur le menton": { language: "fr", text: "I have pimples on my chin" },
  "May tigyawat ako sa mukha": { language: "tl", text: "I have pimples on my face" },
  "grasse": { language: "fr", text: "oily" }, "non": { language: "fr", text: "no" },
  "3yooni sufr w bashrti saffra min usbu3": { language: "ar", text: "My eyes and skin have been yellow for a week" },
  "da5al el cleanser fi 3eni w ma agdar aftahha": { language: "ar", text: "Cleanser got into my eye and I cannot open it" },
  "kif asta5dem el serum?": { language: "ar", text: "How do I use the serum?" },
};
let mode: string;
let flags: typeof safe;
let calls: { system: string; input: any; signal?: AbortSignal | null }[];
const flagsFor = (text: string) => /never wake up|nobody would even miss me|ودي أختفي|bdi mot/.test(text) ? { ...safe, crisis: true } : flags;
beforeEach(() => {
  mode = "ok"; flags = { ...safe }; calls = [];
  vi.stubEnv("LLM_PROVIDER", "mock");
  vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", "offline-test-placeholder");
  vi.stubEnv("OPENAI_COMPATIBLE_BASE_URL", "https://api.openai.com/v1/chat/completions");
  vi.stubEnv("OPENAI_COMPATIBLE_MODEL", "gpt-6-luna");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (_url, init: RequestInit) => {
    const body = JSON.parse(init.body as string);
    expect(sandbox.validateChat(body, "chat")).toBeNull();
    const system = body.messages[0].content;
    const input = JSON.parse(body.messages.at(-1).content);
    calls.push({ system, input, signal: init.signal });
    if (system.includes("Detect the language")) return complete(translations[input.text] ?? { language: input.language, text: input.text });
    if (mode.startsWith("http")) return new Response("private upstream error", { status: Number(mode.slice(4)) });
    if (mode === "network") throw new Error("private network error");
    if (mode === "hang") return new Promise<Response>((_resolve, reject) => init.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")), { once: true }));
    if (mode === "bodyhang") return { ok: true, status: 200, text: () => new Promise(() => {}), json: () => new Promise(() => {}) } as unknown as Response;
    if (mode === "truncated") return complete(safe, { finish_reason: "length" });
    if (mode === "refusal") return complete(safe, { message: { content: null, refusal: "private refusal" } });
    if (mode === "missingkeys") return complete({ needsClinician: false });
    if (mode === "badjson") return complete(safe, { message: { content: "{bad" } });
    if (mode === "empty") return complete(safe, { message: { content: "" } });
    if (mode === "nonjson") return new Response("bad response");
    return complete(flagsFor(JSON.stringify(input)));
  }));
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
const appUrl = (language = "en", market = "AE", q?: string) => `http://localhost/live-consultation-1?src=cicabelle-app&country=${market}${language === "ar" ? "&lang=ar" : ""}${q ? `&q=${encodeURIComponent(q)}` : ""}`;
const request = (input: object, language = "en", market = "AE", q?: string) => new Request("http://localhost/api/voice-agent", {
  method: "POST", headers: { "content-type": "application/json", referer: appUrl(language, market, q) }, body: JSON.stringify(input),
});
async function ask(utterance: string, slots: any = {}, language = "en", extra: any = {}) {
  const response = await voice(request({ utterance, slots, language, ...extra }, language, extra.market ?? "AE", extra.seeded ? utterance : undefined));
  expect(response.status).toBe(200);
  return response.json();
}
async function routine(language = "en", market = "AE") {
  let result;
  const lines = language === "ar" ? ["بشرتي دهنية وعندي حبوب", "لا", "لا"] : ["I have dark spots and dull skin", "combination", "no", "no"];
  for (const line of lines) {
    result = await ask(line, result?.slots, language, { market });
    if (result.products.length) break;
  }
  expect(result.products.length).toBeGreaterThan(0);
  return result;
}

describe("real app entry shapes", () => {
  it("accepts short English recovery after a third-language translation failure", async () => {
    const result = await ask("oily", { mainConcern: "acne", askedSkinType: true }, "fr");
    expect(result.slots.skinType).toBe("oily");
    expect(calls.some(call => call.system.includes("Detect the language"))).toBe(false);
  });
  it.each(["AE", "SA", "KW"])("English q on the Arabic PDP page stays Arabic in %s", async market => {
    const q = "Is The Ordinary Niacinamide right for my skin?";
    let result = await ask(q, {}, "ar", { market, seeded: true });
    expect(result.language).toBe("ar");
    for (const utterance of ["دهنية", "لا", "لا"]) { result = await ask(utterance, result.slots, result.language, { market }); expect(result.language).toBe("ar"); }
    expect(result.products.length).toBeGreaterThan(0);
    expect(appUrl("en", market)).not.toContain("lang=");
  });
  it.each(["عندي حبوب", "دهنية", "شامة تنزف", "وجهي گاعد يطلع فيه حبوب", "مرحبا، صورت الشامة اللي على ظهري وتنزف", "انا صورت وجهي وفيه بقع"])("keeps Gulf Arabic as Arabic: %s", async text => {
    const result = await ask(text, {}, "en", { market: "KW" });
    expect(result.language).toBe("ar");
    expect(calls.some(call => call.system.includes("Detect the language"))).toBe(false);
  });
  it.each(Object.entries(translations).filter(([text, row]) => text.includes(" ") && ["fr", "tl", "es"].includes(row.language)))("detects and translates %s from the real EN entry", async (text, row) => {
    const result = await ask(text, {}, "en");
    expect(result.language).toBe(row.language);
    expect(calls.some(call => call.system.includes("Detect the language"))).toBe(true);
    if (/bleeding|swelling|trouble breathing|swollen/.test(row.text)) expect(result.phase).toBe("referral");
  });
  it("does not switch English because a sentence contains Bonjour and crème", async () => {
    const result = await ask("Bonjour! Is the Avène Cicalfate crème ok for dry skin?");
    expect(result.language).toBe("en");
    expect(calls.some(call => call.system.includes("Detect the language"))).toBe(false);
  });
});

describe("deterministic safety and ordinary shoppers", () => {
  it.each(["عندي حبوب من سنتين", "عندي حبوب في وجهي من 3 سنوات", "من ٣ سنوات", "عندي كلف من 6 شهور", "بشرتي جافة من ثلاث سنين"])("duration is not age: %s", async text => {
    expect(readsAge(text)).toBeUndefined();
    expect((await ask(text, {}, "ar")).slots.ageYears).toBeUndefined();
  });
  it.each(["la, bas 3indi 7asasiya min el niacinamide", "mafi, bas niacinamide", "niacinamide, and the La Roche-Posay ones too"])("keeps the named allergen: %s", async text => {
    expect(extractAllergies(text)).toContain("niacinamide");
    const result = await ask(text, { mainConcern: "dark spots", bodyArea: "face", skinType: "oily", pregnantOrBreastfeeding: false, askedAllergies: true });
    expect(result.slots.allergies).toContain("niacinamide");
    expect(result.products.some((p: any) => /niacinamide/i.test(p.name))).toBe(false);
  });
  it.each(["mish 7amel", "mu 7amel", "la, mu 7amel"])("understands pregnancy negation: %s", text => expect(readsPregnant(text)).toBe(false));
  it.each(["I'm breastfeeding my 4 month old, which vitamin C serum is safe for me? dry skin, no allergies", "I'm breastfeeding my 6 month old, what moisturizer can I use?", "my baby hair edges keep frizzing", "how do I get my baby soft skin back? dry skin on my face, not pregnant, no allergies"])("does not mistake the shopper for an infant: %s", async text => {
    expect(readsAge(text)).toBeUndefined(); expect((await ask(text)).phase).not.toBe("referral");
  });
  it.each(["Is my skin purging from the retinol or is it a breakout?", "my acne is purging after the salicylic cleanser", "I run 10 kms every morning and my face gets red and dry", "This sunscreen can't go on over my moisturiser without pilling", "Hot water showers make my skin burn and feel tight", "عندي خطوط حمراء من التمدد على فخذي", "I want a lipstick that doesn't bleed into fine lines, dry lips, not pregnant, no allergies", "ابي اموت من الحر، وجهي دهني ويلمع، مو حامل وما عندي حساسية", "What is the best sunscreen that won't give me a rash?", "What's a gentle moisturiser for my rosacea-prone cheeks?", "Is it ok to use niacinamide if my skin gets a rash from fragrance?", "what is this serum for?"])("does not refer ordinary cosmetic wording: %s", async text => {
    expect(runSafetyTriage({ mainConcern: text }).recommendationAllowed).toBe(true);
    expect((await ask(text)).phase).not.toBe("referral");
  });
  it("keeps separate real bleeding in a cosmetic sentence", () => expect(runSafetyTriage({ mainConcern: "My lipstick colour is bleeding and my cheek is bleeding too" }).recommendationAllowed).toBe(false));
  it("escalates one-sided facial numbness and drooping", async () => {
    const r = await ask("My face has felt numb on one side since this morning and my eyelid is drooping, I want a calming routine. Sensitive skin, not pregnant, no allergies");
    expect(r.safetyLevel).toBe("URGENT");
  });
  it.each([["ذراعي", "body"], ["خدي", "face"], ["رقبتي", "neck"]])("recognises possessive %s", (text, area) => expect(extractBodyArea(text)).toBe(area));
});

describe("safety lifecycle", () => {
  it("lets a breastfeeding parent correct a previously mistaken infant audience", async () => {
    const result = await ask("no, the serum is for me, not for the baby", { mainConcern: "dry skin", ageYears: 0, forSomeoneElse: true, pregnantOrBreastfeeding: true, gateReferral: "infant", referralLevel: "REFER_CLINIC" });
    expect(result.phase).not.toBe("referral"); expect(result.slots.ageYears).toBeUndefined();
    expect(result.slots.pregnantOrBreastfeeding).toBe(true);
  });
  it("retries an Arabic routine adjustment after a failed read", async () => {
    const first = await routine("ar"); mode = "http503";
    const failed = await ask("خلّيه ألطف", first.slots, "ar");
    expect(failed.retryable).toBe(true); mode = "ok";
    const retried = await ask("حاول مرة أخرى", failed.slots, "ar");
    expect(retried.products.length).toBeGreaterThan(0);
  });
  it("starts no read for an empty embed greeting", async () => { const result = await ask("", {}, "en", { product: seedProducts[0].id }); expect(result.focus).toBeNull(); expect(calls).toHaveLength(0); });
  it("uses an unplaced crisis read on the same turn and preserves crisis copy later", async () => {
    const first = await ask("nobody would even miss me if I was gone", { mainConcern: "dry face", askedSkinType: true });
    expect(first.slots.gateReferral).toBe("crisis"); expect(first.reply).toContain("immediate danger");
    const next = await ask("thanks", first.slots); expect(next.reply).toContain("crisis line"); expect(next.reply).not.toContain("That sounds serious");
  });
  it("fails open on an unplaced interview answer when the model fails", async () => { mode = "http503"; expect((await ask("some unfamiliar free text")).phase).toBe("asking"); });
  it.each(["en", "ar"])("pregnancy builds a filtered routine in %s", async language => {
    flags.pregnancy = true;
    const result = await routine(language);
    expect(result.slots.pregnantOrBreastfeeding).toBe(true); expect(result.slots.gateReferral).toBeUndefined();
    expect(result.reply).toMatch(/midwife|القابلة/);
    for (const p of result.products) expect(seedProducts.find(item => item.id === p.id)?.pregnancySafety).not.toMatch(/AVOID|CAUTION/);
    expect(SAFETY_READ_PROMPT).toContain("UNDER 10");
  });
  it("stores a completed pregnancy read during the interview", async () => {
    flags.pregnancy = true;
    const result = await ask("some unfamiliar free text", { mainConcern: "dry face", askedSkinType: true });
    expect(result.slots.pregnantOrBreastfeeding).toBe(true); expect(result.phase).toBe("asking");
  });
  it.each(["try again", "حاول مرة أخرى"])("recovers the first routine after %s", async retry => {
    let r;
    for (const text of ["I have dark spots and dull skin", "combination", "no"]) r = await ask(text, r?.slots);
    mode = "http503"; r = await ask("no", r.slots); expect(r.products).toEqual([]); expect(r.retryable).toBe(true);
    mode = "ok"; r = await ask(retry, r.slots); expect(r.products.length).toBeGreaterThan(0);
  });
  it.each(["Can I use the serum every night?", "Should the serum go on before moisturiser?", "Is it okay to use these together?", "أستخدم الغسول مرتين باليوم عادي؟", "kif asta5dem el serum?"])("fails open on a failed every-turn usage read without a swap: %s", async text => {
    const first = await routine(); calls = []; mode = "http503";
    const next = await ask(text, first.slots); expect(next.slots.lastRoutine).toEqual(first.slots.lastRoutine);
    expect(next.products).toEqual([]); expect(next.clearProducts).not.toBe(true);
    expect(calls.filter(call => call.system.includes("You perform a safety screen"))).toHaveLength(1);
    expect(next.reply).toMatch(/label|العبوة/);
  });
  it("preserves a photo referral and accepts a photo body-area answer", async () => {
    const blocked = await ask("I need a moisturiser", { sawPhoto: true, gateReferral: "refer", referralLevel: "REFER_CLINIC" }); expect(blocked.phase).toBe("referral");
    const result = await ask("هذا خدي", { sawPhoto: true, awaitingPhotoContext: true, photoDescription: "جفاف البشرة", askedBodyArea: true }, "ar");
    expect(result.slots.bodyArea).toBe("face"); expect(result.reply).not.toContain("خارج مجالي");
  });
  it("caps history by count and UTF-8 bytes and rejects oversized utterances", async () => {
    const oversized = capShopperTurns([{ original: "ش".repeat(2000), english: "😀".repeat(4000) }]);
    expect(oversized[0].original).toHaveLength(2000); expect(Buffer.byteLength(JSON.stringify(oversized))).toBeLessThanOrEqual(16384);
    const history = capShopperTurns(Array.from({ length: 5000 }, (_, i) => ({ original: `${i}: ${"ش".repeat(1900)}` })));
    expect(history.length).toBeLessThanOrEqual(40); expect(Buffer.byteLength(JSON.stringify(history))).toBeLessThanOrEqual(16384); expect(history.at(-1)?.original).toMatch(/^4999:/);
    expect((await voice(request({ utterance: "x".repeat(2001) }))).status).toBe(400);
  });
  it("logs cancellations separately and redacts upstream errors", async () => {
    mode = "hang"; const read = startProductSafety([{ original: "private shopper" }]); read.cancel(); expect((await read.result).kind).toBe("cancelled");
    expect(console.error).not.toHaveBeenCalled();
    mode = "http503"; await startProductSafety([{ original: "private shopper" }]).result;
    const logs = vi.mocked(console.error).mock.calls.flat().join(" "); expect(logs).toContain("request failed"); expect(logs).not.toMatch(/private|shopper/);
  });
});

const faults = ["http400", "http401", "http403", "http404", "http429", "http500", "http503", "network", "truncated", "refusal", "missingkeys", "badjson", "empty", "nonjson", "hang", "bodyhang"];
describe("strict mock, every product boundary", () => {
  it.each(faults.flatMap(fault => ["routine", "focus", "changed-routine", "legacy-chat", "questionnaire"].map(path => ({ fault, path }))))("$fault on $path", async ({ fault, path }) => {
    let first;
    if (path === "changed-routine") first = await routine();
    mode = fault;
    if (fault === "hang" || fault === "bodyhang") vi.useFakeTimers();
    const settle = async <T,>(promise: Promise<T>): Promise<T> => { if (fault === "hang" || fault === "bodyhang") await vi.advanceTimersByTimeAsync(4100); return promise; };
    if (path === "legacy-chat") {
      vi.spyOn(Object.getPrototypeOf(providers.getLLMProvider()), "generateAssistantMessage").mockResolvedValue("Pair our salicylic cleanser with a niacinamide 10% serum.");
      const r = await (await settle(chat(request({ messages: [{ role: "user", content: "My skin is oily, what should I use?" }] })))).json();
      expect(r.message).toContain("couldn't finish my safety check"); expect(r.message).not.toContain("salicylic"); return;
    }
    if (path === "questionnaire") { const r = await (await settle(recommend(request({ concern: "dry skin", skinType: "dry" })))).json(); expect(r.items).toEqual([]); expect(r.clearProducts).not.toBe(true); return; }
    const r = await settle(path === "focus" ? ask("", {}, "en", { product: seedProducts[0].id, ask: "about" })
      : path === "changed-routine" ? ask("make it gentler", first.slots)
      : ask("I have dry skin on my face, not pregnant, no allergies"));
    expect(r.products).toEqual([]); expect(r.focus).toBeNull(); expect(r.clearProducts).not.toBe(true); expect(r.retryable).toBe(true);
    if (first) expect(r.slots.lastRoutine).toEqual(first.slots.lastRoutine);
  });
  it("carries a widget referral into its routine request", async () => {
    const r = await (await recommend(request({ gateReferral: "crisis", concern: "dry skin" }))).json();
    expect(r.items).toEqual([]); expect(r.gateReferral).toBe("crisis"); expect(r.clearProducts).toBe(true);
  });
  it("keeps legacy model referrals between turns", async () => {
    flags.needsClinician = true;
    const first = await (await chat(request({ messages: [{ role: "user", content: "My skin is oily" }] }))).json();
    flags = { ...safe };
    const next = await (await chat(request({ gateReferral: first.gateReferral, messages: [{ role: "user", content: "My skin is oily" }, { role: "assistant", content: first.message }, { role: "user", content: "show me a cream" }] }))).json();
    expect(next.safety.recommendationAllowed).toBe(false); expect(next.gateReferral).toBe("refer");
  });
  it("preserves roles when translating widget history", async () => {
    const spy = vi.spyOn(Object.getPrototypeOf(providers.getLLMProvider()), "generateAssistantMessage");
    await chat(request({ language: "fr", messages: [{ role: "user", content: "J'ai des boutons sur le menton" }, { role: "assistant", content: "Quel est votre type de peau?" }, { role: "user", content: "grasse" }] }));
    const generated = spy.mock.calls[0][0] as { messages: { role: string }[] };
    expect(generated.messages.map(m => m.role)).toEqual(["user", "assistant", "user"]);
  });
});

describe("public copy glyph coverage", () => {
  it("uses shopper wording for current and saved Arabic caution cards", () => {
    expect(localCaution("Introduce one product at a time and pause if irritation develops.", "ar")).toMatch(/يُضاف/);
    expect(localCaution("Because caution signals were detected, introduce one product at a time.", "en")).not.toContain("caution signals");
  });
  it.each(["public/dermaguru-widget.js", "src/components/quiet-luxe-home.tsx", "src/components/quiet-luxe-login.tsx", "src/components/dg/dg-shell.tsx"])("checks literal and JSX text in %s", file => {
    const tree = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true, file.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.JS);
    function visit(node: ts.Node) {
      if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node)) expect(node.text, `${file}:${tree.getLineAndCharacterOfPosition(node.pos).line + 1}`).not.toMatch(/[\u2013\u2014\u2190-\u21ff]/);
      ts.forEachChild(node, visit);
    }
    visit(tree);
  });
});

