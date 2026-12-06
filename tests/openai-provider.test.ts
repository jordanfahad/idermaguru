import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getLLMProvider, UNREADABLE_ANSWER } from "../src/services/llm/provider";

const fetchMock = vi.fn();
const shopper = "private-shopper-phrase";
const answer = { makesSense: true, onTopic: true, needsClinician: true };
const completion = (content = JSON.stringify(answer), extra = {}) => Response.json({
  choices: [{ message: { content }, ...extra }],
});
const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body);

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("LLM_PROVIDER", "openai-compatible");
  vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", "unit-test-placeholder");
  vi.stubEnv("OPENAI_COMPATIBLE_MODEL", undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("OpenAI reader and intake", () => {
  it.each([
    { needsClinician: true },
    { needsClinician: true, makesSense: null, onTopic: null },
    { needsClinician: true, makesSense: false, onTopic: false },
  ])("retains an explicit escalation in a partial reader object: %j", async (reading) => {
    fetchMock.mockResolvedValueOnce(completion(JSON.stringify(reading)));
    expect((await getLLMProvider().readAnswer("Question", shopper)).needsClinician).toBe(true);
  });

  it("retains an escalation in a parseable completion marked incomplete", async () => {
    fetchMock.mockResolvedValueOnce(completion('{"needsClinician":true}', { finish_reason: "length" }));
    expect((await getLLMProvider().readAnswer("Question", shopper)).needsClinician).toBe(true);
  });
  it.each([undefined, "gpt-4o-mini", "GPT-4.1-MINI-2025-04-14", "gpt-5-nano"])(
    "uses Luna for %s and preserves a clinician result in JSON mode", async (configured) => {
      vi.stubEnv("OPENAI_COMPATIBLE_MODEL", configured);
      fetchMock.mockResolvedValueOnce(completion());
      expect((await getLLMProvider().readAnswer("How does it look?", shopper)).needsClinician).toBe(true);
      expect(sentBody()).toMatchObject({
        model: "gpt-6-luna", reasoning_effort: "none", temperature: 0,
        max_completion_tokens: 256, response_format: { type: "json_object" },
      });
      expect(sentBody()).not.toHaveProperty("max_tokens");
      expect(console.error).not.toHaveBeenCalled();
    },
  );

  it("remaps a sensitive old Sol-family setting without an unsupported temperature", async () => {
    vi.stubEnv("OPENAI_COMPATIBLE_MODEL", "gpt-5-2025-08-07");
    fetchMock.mockResolvedValueOnce(completion());
    await getLLMProvider().readAnswer("Question", shopper);
    expect(sentBody()).toMatchObject({ model: "gpt-6.2-sol", reasoning_effort: "low", max_completion_tokens: 4096 });
    expect(sentBody()).not.toHaveProperty("temperature");
    expect(sentBody()).not.toHaveProperty("max_tokens");
  });

  it("extracts intake using JSON mode", async () => {
    fetchMock.mockResolvedValueOnce(completion('{"skinType":"dry"}'));
    expect(await getLLMProvider().summarizeIntake([{ role: "user", content: shopper }])).toEqual({ skinType: "dry" });
    expect(sentBody().response_format).toEqual({ type: "json_object" });
  });

  it("keeps free text generation out of JSON mode", async () => {
    fetchMock.mockResolvedValueOnce(completion("A cosmetic routine."));
    const text = await getLLMProvider().generateAssistantMessage({
      messages: [{ role: "user", content: shopper }], approvedProducts: [],
      safety: { level: "LOW", reasons: [], recommendationAllowed: true },
    });
    expect(text).toBe("A cosmetic routine.");
    expect(sentBody()).not.toHaveProperty("response_format");
  });
});

describe("one redacted log per failed OpenAI call", () => {
  it.each([
    [400, "invalid_request_error"], [401, "authentication_error"], [403, "permission_error"],
    [404, "not_found_error"], [408, "timeout_error"], [429, "rate_limit_error"], [500, "server_error"],
  ])("records HTTP %s without reading the upstream error body", async (status, errorType) => {
    vi.stubEnv("OPENAI_COMPATIBLE_MODEL", "gpt-5-mini-2025-08-07");
    const response = new Response(JSON.stringify({ error: { type: shopper, message: shopper } }), { status });
    const readBody = vi.spyOn(response, "text");
    const readJson = vi.spyOn(response, "json");
    fetchMock.mockResolvedValueOnce(response);
    await getLLMProvider().readAnswer("Question", shopper).catch(() => undefined);
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      `llm request failed ${JSON.stringify({ status, model: "gpt-6.1-terra", errorType })}`,
    );
    expect(readBody).not.toHaveBeenCalled();
    expect(readJson).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain(shopper);
    expect(JSON.stringify(vi.mocked(console.error).mock.calls)).not.toContain("gpt-5-mini");
  });

  it("logs network failures before the offline fallback, without raw exceptions", async () => {
    fetchMock.mockRejectedValueOnce(new TypeError(shopper));
    expect(await getLLMProvider().readAnswer("Question", shopper)).toEqual(UNREADABLE_ANSWER);
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      'llm request failed {"status":null,"model":"gpt-6-luna","errorType":"network_error"}',
    );
  });

  it.each([
    [() => new Response(shopper), "invalid_response"],
    [() => completion(shopper), "invalid_response"],
    [() => completion("null"), "invalid_response"],
    [() => completion("[]"), "invalid_response"],
    [() => completion(""), "empty_response"],
    [() => completion('{"needsClinician":', { finish_reason: "length" }), "incomplete_response"],
    [() => completion("", { message: { refusal: shopper } }), "refusal"],
  ])("falls back from an unusable completion without logging its contents (%s)", async (response, errorType) => {
    fetchMock.mockResolvedValueOnce(response());
    expect(await getLLMProvider().readAnswer("Question", shopper)).toEqual(UNREADABLE_ANSWER);
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      `llm request failed ${JSON.stringify({ status: 200, model: "gpt-6-luna", errorType })}`,
    );
  });
});
