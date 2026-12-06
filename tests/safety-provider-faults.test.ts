import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as turn } from "../src/app/api/voice-agent/route";
import { POST as recommend } from "../src/app/api/recommendations/route";
import { POST as chat } from "../src/app/api/chat/message/route";
import { POST as vision } from "../src/app/api/voice-agent/vision/route";
import { POST as speech } from "../src/app/api/voice-agent/speech/route";
import { POST as transcribe } from "../src/app/api/voice-agent/transcribe/route";
import { getLLMProvider } from "../src/services/llm/provider";
import { localise } from "../src/services/language";

vi.mock("@/server/db", () => ({ getPrisma: () => null, getTenantPrisma: () => null }));
vi.mock("@/lib/rate-limit", async importOriginal => ({
  ...await importOriginal<typeof import("../src/lib/rate-limit")>(), rateLimit: () => null,
}));

const request = (path: string, body: unknown) => new Request(`http://localhost${path}`, {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body),
});
const completion = (content: string, extra = {}) => Response.json({ choices: [{ message: { content }, ...extra }] });
const secretText = "private-fault-probe";
const fetchMock = vi.fn();

beforeEach(() => {
  vi.stubEnv("LLM_PROVIDER", "openai-compatible");
  vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", "offline-test-placeholder");
  vi.stubEnv("OPENAI_COMPATIBLE_MODEL", " gpt-6-luna\n");
  vi.stubEnv("OPENAI_COMPATIBLE_BASE_URL", "https://api.openai.com/v1/chat/completions");
  vi.stubEnv("OPENAI_VISION_MODEL", "gpt-6-luna");
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
  fetchMock.mockReset();
});
afterEach(() => {
  vi.clearAllTimers(); vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs();
});

/** No network escapes this strict in-process upstream. */
function strict(response: () => Response | Promise<Response>) {
  fetchMock.mockImplementation((url: string, init: RequestInit) => {
    expect(url).toBe("https://api.openai.com/v1/chat/completions");
    const body = JSON.parse(init.body as string);
    expect(body.model).toBe("gpt-6-luna");
    expect(body.reasoning_effort).toBe("none");
    expect(body).not.toHaveProperty("max_tokens");
    expect(init.signal).toBeInstanceOf(AbortSignal);
    return response();
  });
}

describe("strict upstream fault harness", () => {
  it.each([
    { needsClinician: true }, { needsClinician: true, makesSense: null, onTopic: null },
  ])("A1: carries partial clinician JSON through the real route (%j)", async reading => {
    strict(() => completion(JSON.stringify(reading)));
    const response = await turn(request("/api/voice-agent", {
      utterance: "my skin is puzzling", language: "en", slots: { mainConcern: "dark spots", askedSkinType: true },
    }));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ phase: "referral", products: [], safetyLevel: "REFER_CLINIC" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  const faults = {
    empty: () => completion(""),
    refusal: () => completion("", { message: { refusal: secretText } }),
    truncated: () => completion("partial", { finish_reason: "length" }),
    invalid: () => new Response("not-json"),
    http400: () => new Response(secretText, { status: 400 }),
    http404: () => new Response(secretText, { status: 404 }),
  };
  it.each(Object.entries(faults))("A2: both legacy routes recover from %s", async (_name, fault) => {
    strict(fault);
    const reco = await recommend(request("/api/recommendations", { concern: "dryness", skinType: "dry" }));
    expect(reco.status).toBe(200);
    expect(await reco.json()).toMatchObject({ source: "mock", explanation: expect.any(String) });
    const message = await chat(request("/api/chat/message", { messages: [{ role: "user", content: "dry skin" }] }));
    expect(message.status).toBe(200);
    expect(await message.json()).toMatchObject({ provider: "mock", message: expect.any(String) });
    expect(console.error).toHaveBeenCalledTimes(3);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(secretText);
  });

  it("A2: non-JSON intake falls back without failing the chat route", async () => {
    strict(() => completion("not a JSON intake"));
    expect((await chat(request("/api/chat/message", { messages: [{ role: "user", content: "dry skin" }] }))).status).toBe(200);
    expect(console.error).toHaveBeenCalledTimes(1);
  });

  function timedSignal() {
    vi.useFakeTimers();
    // Native AbortSignal.timeout uses native timers, so adapt only the clock.
    return vi.spyOn(AbortSignal, "timeout").mockImplementation(ms => {
      const controller = new AbortController();
      setTimeout(() => controller.abort(new DOMException("Timed out", "TimeoutError")), ms);
      return controller.signal;
    });
  }
  function hangingFetch() {
    fetchMock.mockImplementation((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
      expect(init.signal).toBeInstanceOf(AbortSignal);
      init.signal!.addEventListener("abort", () => reject(init.signal!.reason), { once: true });
    }));
  }
  it.each([
    ["chat", 10_000], ["vision", 20_000], ["TTS", 15_000], ["STT", 15_000],
  ] as const)("B1: %s aborts at %i ms and logs only a redacted timeout", async (kind, ms) => {
    const timeout = timedSignal(); hangingFetch();
    const pending = kind === "chat" ? getLLMProvider().readAnswer("Question", secretText)
      : kind === "vision" ? vision(request("/api/voice-agent/vision", { image: `data:image/jpeg;base64,${"a".repeat(80)}` }))
      : kind === "TTS" ? speech(request("/api/voice-agent/speech", { text: secretText, language: "en" }))
      : transcribe(new Request("http://localhost/api/voice-agent/transcribe", { method: "POST", body: new Uint8Array(2048) }));
    await vi.advanceTimersByTimeAsync(ms - 1);
    expect(console.error).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    const result = await pending;
    expect(timeout).toHaveBeenCalledWith(ms);
    if (result instanceof Response) expect(result.status).toBe(502);
    else expect(result.needsClinician).toBe(false);
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(vi.mocked(console.error).mock.calls[0][0]).toContain('"errorType":"timeout_error"');
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(secretText);
  });

  it("B1: a TTS body stall after headers is also logged once", async () => {
    timedSignal();
    fetchMock.mockImplementation((_url: string, init: RequestInit) => Promise.resolve(new Response(new ReadableStream({
      start(controller) { init.signal!.addEventListener("abort", () => controller.error(init.signal!.reason), { once: true }); },
    }))));
    const response = await speech(request("/api/voice-agent/speech", { text: "stream timeout fixture", language: "en" }));
    const body = response.arrayBuffer();
    const outcome = expect(body).rejects.toMatchObject({ name: "TimeoutError" });
    await vi.advanceTimersByTimeAsync(15_000);
    await outcome;
    expect(console.error).toHaveBeenCalledTimes(1);
    expect(vi.mocked(console.error).mock.calls[0][0]).toContain('"errorType":"timeout_error"');
  });

  it("B2: a stalled translation returns authored text at 4s and never caches the late result", async () => {
    timedSignal(); hangingFetch();
    const text = "This authored question must survive the translation timeout.";
    const pending = localise(text, "fr", getLLMProvider());
    await vi.advanceTimersByTimeAsync(4_000);
    expect(await pending).toBe(text);
    expect(console.info).toHaveBeenCalledWith("llm budget exceeded {localise}");
    strict(() => completion("Une question claire."));
    expect(await localise(text, "fr", getLLMProvider())).toBe("Une question claire.");
    await vi.advanceTimersByTimeAsync(6_000);
  });

  it("B2: the offline fallback is never used or cached as a translation", async () => {
    strict(() => new Response("fault", { status: 404 }));
    const text = "The authored question is retained after any failed translation, including a fallback provider returning its own routine sentence.";
    const provider = getLLMProvider();
    expect(await localise(text, "de", provider)).toBe(text);
    strict(() => completion("Eine klare Frage."));
    expect(await localise(text, "de", provider)).toBe("Eine klare Frage.");
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("B3: an answer arriving at 2s is used, a stalled read stops at 2.5s", async () => {
    vi.useFakeTimers();
    strict(() => new Promise(resolve => setTimeout(() => resolve(completion('{"needsClinician":true}')), 2_000)));
    const body = { utterance: "my skin is puzzling", slots: { mainConcern: "dark spots", askedSkinType: true } };
    const first = turn(request("/api/voice-agent", body));
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await (await first).json()).toMatchObject({ phase: "referral" });
    strict(() => new Promise(() => {}));
    const stalled = turn(request("/api/voice-agent", body));
    await vi.advanceTimersByTimeAsync(2_500);
    expect((await stalled).status).toBe(200);
    expect(console.info).toHaveBeenCalledWith("llm budget exceeded {readAnswer}");
  });

  it("B3: an off-topic bridge makes no model call", async () => {
    strict(() => { throw new Error("Unexpected model call"); });
    expect((await turn(request("/api/voice-agent", {
      utterance: "who won the football", slots: { mainConcern: "dry skin", gaveRoutine: true, skinType: "dry", pregnantOrBreastfeeding: false, allergies: [] },
    }))).status).toBe(200);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
