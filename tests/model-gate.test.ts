import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { createContext, runInContext } from "node:vm";
import { createRequire } from "node:module";
import { POST as turn } from "../src/app/api/voice-agent/route";
import { POST as recommend } from "../src/app/api/recommendations/route";
import { POST as chat } from "../src/app/api/chat/message/route";
import * as catalog from "../src/services/catalog";
import * as providers from "../src/services/llm/provider";
import { startProductSafety } from "../src/services/product-safety";
import { translateInbound } from "../src/services/inbound-translation";
import { seedProducts } from "../src/data/seed-catalog";

vi.unmock("@/services/product-safety");
vi.unmock("@/services/inbound-translation");
vi.mock("@/server/db", () => ({ getPrisma: () => null, getTenantPrisma: () => null }));

// The supplied harness is copied byte-for-byte. Reuse its request validator
// without starting its listener or changing its legacy response fixtures.
const harness = readFileSync("tests/fixtures/strict-openai.source.txt", "utf8");
const sandbox = createContext({ require: createRequire(import.meta.url), process: { argv: [] }, Buffer });
runInContext(harness.slice(0, harness.indexOf("const server = http.createServer")), sandbox);
const strictValidate = sandbox.validateChat as (body: unknown, route: string) => unknown;
const safe = { needsClinician: false, urgent: false, crisis: false, eatingDisorder: false, child: false, infant: false, pregnancy: false };
const completed = (data: unknown, extra: Record<string, unknown> = {}) => Response.json({ choices: [{ finish_reason: "stop", message: { content: JSON.stringify(data) }, ...extra }] });
const request = (body: unknown) => new Request("http://localhost/api/voice-agent", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const focus = (extra: Record<string, unknown> = {}) => turn(request({ product: seedProducts[0].id, language: "en", ask: "about", ...extra })).then(response => response.json());
const ask = (utterance: string, slots: Record<string, unknown> = {}) => turn(request({ utterance, slots, language: "en" })).then(response => response.json());
async function routine() {
  let result;
  for (const line of ["I have dark spots and dull skin", "combination", "no", "no"]) result = await ask(line, result?.slots);
  expect(result.products.length).toBeGreaterThan(0);
  return result;
}
let mode: string;
let reading: Record<string, unknown>;
let delay: number;
let seen: { prompt: string; input: unknown; signal: AbortSignal }[];

function fault(kind: string) {
  if (kind.startsWith("http")) return new Response("synthetic fault", { status: Number(kind.slice(4)) });
  if (kind === "truncated") return completed(safe, { finish_reason: "length" });
  if (kind === "refusal") return completed(safe, { message: { content: null, refusal: "synthetic refusal" } });
  if (kind === "empty") return completed(safe, { message: { content: "" } });
  if (kind === "nonjson") return new Response("not json");
  if (kind === "badjson") return completed(safe, { message: { content: "{bad" } });
  if (kind === "missingkeys") return completed({ hello: "world" });
  return completed(reading);
}

beforeEach(() => {
  mode = "ok"; reading = { ...safe }; delay = 0; seen = [];
  vi.stubEnv("LLM_PROVIDER", "mock");
  vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", "offline-test-placeholder");
  vi.stubEnv("OPENAI_COMPATIBLE_MODEL", " gpt-6-luna ");
  vi.stubEnv("OPENAI_COMPATIBLE_BASE_URL", "https://api.openai.com/v1/chat/completions");
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== "https://api.openai.com/v1/chat/completions") throw new Error("External network disabled");
    const body = JSON.parse(init!.body as string);
    expect(strictValidate(body, "chat")).toBeNull();
    expect(init!.signal).toBeInstanceOf(AbortSignal);
    const prompt = body.messages.map((message: { content: string }) => message.content).join("\n");
    const input = JSON.parse(body.messages.at(-1).content);
    seen.push({ prompt, input, signal: init!.signal as AbortSignal });
    if (mode === "hang" || delay) await new Promise<void>((resolve, reject) => {
      const timer = mode === "hang" ? undefined : setTimeout(resolve, delay);
      init!.signal!.addEventListener("abort", () => { clearTimeout(timer); reject(new DOMException("aborted", "AbortError")); }, { once: true });
    });
    return fault(mode);
  }));
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("fail-closed product safety read", () => {
  it("allows a focus card only after every flag is false", async () => {
    expect((await focus()).focus.id).toBe(seedProducts[0].id);
    expect(seen).toHaveLength(1);
  });
  it.each(Object.keys(safe).filter(flag => flag !== "pregnancy").flatMap(flag => ["en", "ar"].map(language => ({ flag, language }))))("any parseable true $flag flag blocks the $language card and remains sticky", async ({ flag, language }) => {
    reading = { [flag]: true };
    const first = await focus({ language });
    expect(first.focus).toBeNull(); expect(first.products).toEqual([]);
    expect(first.phase).toBe("referral"); expect(first.slots.gateReferral).toBeTruthy();
    if (language === "ar") expect(first.reply).toMatch(/[\u0600-\u06ff]/);
    reading = { ...safe };
    const next = await focus({ slots: first.slots, utterance: "Can you show me the cleanser?" });
    expect(next.products).toEqual([]); expect(next.focus).toBeNull();
    expect(next.slots.gateReferral).toBe(first.slots.gateReferral);
  });
  it.each(["http400", "http401", "http403", "http404", "http429", "http500", "http503", "truncated", "refusal", "empty", "nonjson", "badjson", "missingkeys"])("%s never exposes products", async kind => {
    mode = kind;
    const result = await focus({ slots: { skinType: "dry" } });
    expect(result.products).toEqual([]); expect(result.focus).toBeNull();
    expect(result.clearProducts).not.toBe(true); expect(result.slots.skinType).toBe("dry");
    expect(result.slots.gateReferral).toBeUndefined();
    expect(result.reply).toContain("couldn't finish my safety check");
  });
  it("retries the same text without trusting a client pass claim", async () => {
    mode = "http503";
    const first = await focus({ utterance: "", safetyPassed: true });
    mode = "ok";
    const next = await focus({ utterance: "", slots: first.slots, safetyPassed: true });
    expect(next.focus).toBeTruthy(); expect(seen).toHaveLength(2);
  });
  it("retains all original wording from non-product turns", async () => {
    const first = await turn(request({ utterance: "My skin feels dry", language: "en" })).then(response => response.json());
    const next = await focus({ slots: first.slots, utterance: "show me that cleanser" });
    expect(next.products).toEqual([]);
    const input = seen.at(-1)!.input as { shopperTurns: { original: string }[] };
    expect(input.shopperTurns.map(item => item.original)).toEqual(["My skin feels dry", "show me that cleanser"]);
  });
  it("keeps retained routine cards when the every-turn usage read fails", async () => {
    mode = "http500";
    const result = await turn(request({ utterance: "How often do I use the cleanser?", language: "en", slots: { mainConcern: "dry face", bodyArea: "face", skinType: "dry", allergies: [], pregnantOrBreastfeeding: false, gaveRoutine: true, lastRoutine: [seedProducts[0].id] } })).then(response => response.json());
    expect(result.clearProducts).not.toBe(true); expect(result.products).toEqual([]);
    expect(seen).toHaveLength(1);
  });
  it("gates the first routine and can retry its last answer", async () => {
    let result;
    for (const line of ["I have dark spots and dull skin", "combination", "no"]) result = await ask(line, result?.slots);
    mode = "http503";
    result = await ask("no", result.slots);
    expect(result.products).toEqual([]); expect(result.clearProducts).not.toBe(true);
    expect(result.slots.allergies).toEqual([]);
    mode = "ok";
    result = await ask("no", result.slots);
    expect(result.products.length).toBeGreaterThan(0);
  });
  it.each(["make it stronger", "replace the cleanser", `Do you have ${seedProducts[0].name}?`, "make the routine gentler"])("re-reads a displayed routine on '%s' and preserves previous cards on failure", async line => {
    const initial = await routine(); const count = seen.length;
    mode = "http503";
    const result = await ask(line, initial.slots);
    expect(seen).toHaveLength(count + 1);
    expect(result.products).toEqual([]); expect(result.focus).toBeNull(); expect(result.clearProducts).not.toBe(true);
    expect(result.reply).toContain("couldn't finish my safety check");
  });
  it("a pass cannot downgrade a deterministic urgent referral", async () => {
    const result = await ask("My face is swelling and I cannot breathe");
    expect(result.phase).toBe("referral"); expect(result.safetyLevel).toBe("URGENT");
    expect(result.products).toEqual([]);
  });
  it("gates the legacy recommendation endpoint", async () => {
    reading = { needsClinician: true };
    const result = await recommend(request({ concern: "dry skin", skinType: "dry" })).then(response => response.json());
    expect(result.products).toEqual([]); expect(result.items).toEqual([]);
    expect(result.recommendation.safety.recommendationAllowed).toBe(false);
  });
  it("gates product names in the legacy chat reply", async () => {
    vi.spyOn(Object.getPrototypeOf(providers.getLLMProvider()), "generateAssistantMessage").mockResolvedValue(`Consider ${seedProducts[0].name}.`);
    mode = "http503";
    const result = await chat(request({ messages: [{role:"user", content:"I want a gentle cleanser"}] })).then(response => response.json());
    expect(result.message).toContain("couldn't finish my safety check");
    expect(result.message).not.toContain(seedProducts[0].name);
    expect(result.clearProducts).not.toBe(true); expect(seen).toHaveLength(1);
  });
  it("fails without credentials instead of using an offline fallback", async () => {
    vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", ""); vi.stubEnv("OPENAI_API_KEY", "");
    expect((await focus()).focus).toBeNull(); expect(seen).toHaveLength(0);
  });
  it("preserves a true flag even with a truncated or refused envelope", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => completed({ crisis: true }, { finish_reason: "length" })));
    expect((await focus()).slots.gateReferral).toBe("crisis");
  });
  it("logs one fixed line with no input or output text", async () => {
    await startProductSafety([{ original: "private synthetic phrase" }]).result;
    expect(console.info).toHaveBeenCalledTimes(1);
    expect(vi.mocked(console.info).mock.calls[0][0]).toMatch(/^safety read \{"result":"pass","ms":\d+\}$/);
  });
});

describe("abort budgets and latency", () => {
  it.each([100, 1200])("overlaps an 800 ms catalogue read with the %d ms model read", async latency => {
    vi.useFakeTimers(); delay = latency;
    const lookup = catalog.productForReference;
    vi.spyOn(catalog, "productForReference").mockImplementation(async (...args) => {
      await new Promise(resolve => setTimeout(resolve, 800)); return lookup(...args);
    });
    const started = Date.now(); const pending = focus();
    const elapsed = Math.max(800, latency);
    await vi.advanceTimersByTimeAsync(elapsed);
    expect((await pending).focus).toBeTruthy(); expect(Date.now() - started).toBe(elapsed);
    process.stdout.write(`GATE LATENCY overlap | catalogue=800ms | mock=${latency}ms | elapsed=${elapsed}ms\n`);
  });
  it.each([0, 1200, 2600])("product gate adds at most the remaining mock read time (%d ms)", async latency => {
    vi.useFakeTimers(); delay = latency;
    const started = Date.now(); const pending = focus();
    await vi.advanceTimersByTimeAsync(latency);
    const result = await pending;
    expect(result.focus).toBeTruthy(); expect(Date.now() - started).toBe(latency);
    process.stdout.write(`GATE LATENCY product | mock=${latency}ms | elapsed=${Date.now() - started}ms\n`);
  });
  it("an unresponsive read aborts at 4000 ms and exposes no products", async () => {
    vi.useFakeTimers(); mode = "hang";
    const pending = focus(); await vi.advanceTimersByTimeAsync(4_000);
    const result = await pending;
    expect(result.focus).toBeNull(); expect(seen[0].signal.aborted).toBe(true);
    expect(vi.mocked(console.info).mock.calls[0][0]).toBe('safety read {"result":"timeout","ms":4000}');
    process.stdout.write("GATE LATENCY product | mock=hang | elapsed=4000ms | aborted=true\n");
  });
  it("a hung every-turn read fails open after four seconds on an intake question", async () => {
    vi.useFakeTimers(); mode = "hang";
    const started = Date.now();
    const pending = turn(request({ utterance: "My skin feels dry", language: "en" })).then(response => response.json());
    await vi.advanceTimersByTimeAsync(4000);
    const result = await pending;
    expect(result.products).toEqual([]); expect(result.focus).toBeUndefined();
    expect(Date.now() - started).toBe(4000); expect(seen).toHaveLength(1);
    process.stdout.write("GATE LATENCY intake | mock=hang | elapsed=4000ms | fail open\n");
  });
  it("aborts when response headers arrive but the body hangs", async () => {
    vi.useFakeTimers();
    let signal: AbortSignal | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url, init) => { signal = init.signal; return { ok: true, json: () => new Promise(() => {}) }; }));
    const pending = startProductSafety([]).result;
    await vi.advanceTimersByTimeAsync(4000);
    expect(await pending).toMatchObject({kind:"timeout"}); expect(signal?.aborted).toBe(true);
  });
  it("aborts inbound translation at the same total deadline", async () => {
    vi.useFakeTimers(); mode = "hang";
    const pending = translateInbound("bonjour", "fr");
    await vi.advanceTimersByTimeAsync(4000);
    expect(await pending).toBeUndefined(); expect(seen[0].signal.aborted).toBe(true);
    process.stdout.write("INBOUND LATENCY translation | mock=hang | elapsed=4000ms | aborted=true\n");
  });
});
