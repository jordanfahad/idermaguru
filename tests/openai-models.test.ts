import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chatCompletionParameters, logModelFailure, resolveChatModel } from "../src/lib/openai-models";

beforeEach(() => {
  vi.spyOn(console, "info").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("retiring chat models", () => {
  it.each([
    ["gpt-5", "gpt-6.2-sol"], ["gpt-5-pro", "gpt-6.2-sol"],
    ["gpt-5-mini", "gpt-6.1-terra"], ["gpt-5-nano", "gpt-6-luna"],
    ["o3", "gpt-6.2-sol"], ["o3-pro", "gpt-6.2-sol"],
    ["gpt-4o", "gpt-6-luna"], ["gpt-4o-mini", "gpt-6-luna"],
    ["gpt-4.1", "gpt-6-luna"], ["gpt-4.1-mini", "gpt-6-luna"],
    ["gpt-4.1-nano", "gpt-5.6-luna"], ["gpt-5.1", "gpt-6.2-sol"],
    ["gpt-5.4-nano", "gpt-6-luna"], ["gpt-5.3-codex", "gpt-6.2-sol"],
    ["gpt-4-turbo", "gpt-5.6-sol"], ["gpt-4.5-preview", "gpt-6-luna"],
    ["o1", "gpt-5.6-sol"], ["o1-mini", "gpt-5.6-terra"],
    ["o1-pro", "gpt-5.6-sol"], ["o1-preview", "gpt-6.2-sol"],
    ["o3-mini", "gpt-5.6-sol"], ["o4-mini", "gpt-5.6-terra"],
    ["gpt-5.2-codex", "gpt-5.6-sol"], ["codex-mini-latest", "gpt-5-codex-mini"],
    ["gpt-3.5-turbo-instruct", "gpt-5.6-terra"], ["babbage-002", "gpt-5.6-terra"],
    ["davinci-002", "gpt-5.6-terra"],
  ])("resolves %s, dated snapshots and mixed case", (old, replacement) => {
    expect(resolveChatModel(old)).toBe(replacement);
    expect(resolveChatModel(`${old}-2025-08-07`)).toBe(replacement);
    expect(resolveChatModel(` ${old.toUpperCase()}-2025-08-07 `)).toBe(replacement);
  });

  it.each([
    ["gpt-4o-2024-05-13", "gpt-5.6-sol"],
    ["gpt-4o-2024-08-06", "gpt-6-luna"],
    ["gpt-4o-mini-2024-07-18", "gpt-6-luna"],
    ["gpt-4.1-nano-2025-04-14", "gpt-5.6-luna"],
    ["gpt-4-0613", "gpt-5.6-sol"], ["gpt-4-0314", "gpt-6.2-sol"],
    ["gpt-4-32k-0613", "gpt-6-luna"], ["gpt-3.5-turbo-0301", "gpt-5.6-terra"],
    ["gpt-3.5-turbo-0125", "gpt-5.6-terra"], ["chatgpt-4o-latest", "gpt-5.6-sol"],
    ["gpt-5.1-chat-latest", "gpt-5.6-sol"], ["gpt-5.1-codex-mini", "gpt-5.6-terra"],
    ["gpt-4o-search-preview-2025-03-11", "gpt-5.6-terra"],
  ])("honours the documented replacement for %s", (old, replacement) => {
    expect(resolveChatModel(old.toUpperCase())).toBe(replacement);
  });

  it.each([undefined, null, "", "  "])("defaults an absent model (%s) to Luna", (model) => {
    expect(resolveChatModel(model)).toBe("gpt-6-luna");
  });

  it.each([
    [" gpt-6-luna\n", "gpt-6-luna"], ["GPT-6-LUNA", "gpt-6-luna"],
    ["gpt-4.1-mini-2025-04-14", "gpt-6-luna"], [" Merchant/Custom-ID\n", "Merchant/Custom-ID"],
  ])("normalizes the upstream model id %j", (input, expected) => {
    expect(resolveChatModel(input)).toBe(expected);
  });

  it.each([
    "merchant/model-v2", "gpt-6-luna", "gpt-6.2-sol", "gpt-5.2", "gpt-5.4-mini",
    "gpt-5-nano-custom", "gpt-5-nano-2025-08-07-custom", "gpt-4o-mini-tts",
    "gpt-4o-mini-transcribe", "ft:gpt-4o-mini:merchant", "constructor", "__proto__",
  ])("leaves active, custom and non-chat ids unchanged: %s", (model) => {
    expect(resolveChatModel(model)).toBe(model);
  });

  it("logs a remap once per resolved model per instance without the old value", async () => {
    vi.resetModules();
    const { resolveChatModel: resolve } = await import("../src/lib/openai-models");
    resolve("gpt-4o-mini");
    resolve("GPT-4.1-2025-04-14");
    resolve("gpt-6-luna");
    expect(console.info).toHaveBeenCalledExactlyOnceWith("llm model remapped (retired id) -> gpt-6-luna");
  });
});

describe("Chat Completions request compatibility", () => {
  it.each(["gpt-6-luna", "gpt-6.1-terra", "gpt-5.6-luna", "gpt-5.6-sol", "gpt-5.6-terra"])(
    "%s disables reasoning explicitly before sending temperature and JSON mode", (model) => {
      expect(chatCompletionParameters(model, { maxTokens: 400, temperature: 0.2, json: true })).toEqual({
        reasoning_effort: "none", temperature: 0.2, max_completion_tokens: 400,
        response_format: { type: "json_object" },
      });
    },
  );
  it.each(["gpt-6.2-sol", "gpt-6.2-sol-2026-11-01", "gpt-6-astra", "gpt-5.2"])(
    "%s uses low reasoning, no sampling field, and room for reasoning tokens", (model) => {
      expect(chatCompletionParameters(model, { maxTokens: 256, json: true })).toEqual({
        reasoning_effort: "low", max_completion_tokens: 4096, response_format: { type: "json_object" },
      });
      expect(chatCompletionParameters(model, { maxTokens: 8192 })).toMatchObject({ max_completion_tokens: 8192 });
    },
  );
  it("preserves unknown compatible-provider request shapes", () => {
    expect(chatCompletionParameters("merchant-chat", { maxTokens: 256, json: true })).toEqual({
      temperature: 0, max_tokens: 256, response_format: { type: "json_object" },
    });
    expect(chatCompletionParameters("gpt-6-luna")).toEqual({ reasoning_effort: "none", temperature: 0 });
  });

  it("does not put an arbitrary model env value into a failure log", () => {
    logModelFailure("llm", "private-shopper-phrase\nforged-log", 400, "invalid_request_error");
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      'llm request failed {"status":400,"model":"custom-model","errorType":"invalid_request_error"}',
    );
  });
});
