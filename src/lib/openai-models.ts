// Verified against https://developers.openai.com/api/docs/deprecations on 2026-12-06.
// This table covers text/chat models, not audio, image generation or fine-tunes.
const REPLACEMENTS: Readonly<Record<string, string>> = {
  "gpt-5": "gpt-6.2-sol",
  "gpt-5-pro": "gpt-6.2-sol",
  "gpt-5-mini": "gpt-6.1-terra",
  "gpt-5-nano": "gpt-6-luna",
  "o3": "gpt-6.2-sol",
  "o3-pro": "gpt-6.2-sol",
  "gpt-4o": "gpt-6-luna",
  "gpt-4o-mini": "gpt-6-luna",
  "gpt-4.1": "gpt-6-luna",
  "gpt-4.1-mini": "gpt-6-luna",
  "gpt-4.1-nano": "gpt-5.6-luna",
  // This snapshot has a different listed replacement from later GPT-4o releases.
  "gpt-4o-2024-05-13": "gpt-5.6-sol",
  "gpt-5.1": "gpt-6.2-sol",
  "gpt-5.3-codex": "gpt-6.2-sol",
  "gpt-5.4-nano": "gpt-6-luna",
  "gpt-3.5-turbo": "gpt-5.6-terra",
  "gpt-3.5-turbo-0125": "gpt-5.6-terra",
  "gpt-3.5-turbo-1106": "gpt-5.6-terra",
  "gpt-3.5-turbo-0301": "gpt-5.6-terra",
  "gpt-3.5-turbo-0613": "gpt-5.6-terra",
  "gpt-3.5-turbo-16k": "gpt-5.6-terra",
  "gpt-3.5-turbo-16k-0613": "gpt-5.6-terra",
  "gpt-3.5-turbo-completions": "gpt-5.6-terra",
  "gpt-4": "gpt-5.6-sol",
  "gpt-4-0613": "gpt-5.6-sol",
  "gpt-4-0613-completions": "gpt-5.6-sol",
  "gpt-4-completions": "gpt-5.6-sol",
  "gpt-4-1106-preview": "gpt-5.6-sol",
  "gpt-4-turbo": "gpt-5.6-sol",
  "gpt-4-turbo-completions": "gpt-5.6-sol",
  "gpt-4-0314": "gpt-6.2-sol",
  "gpt-4-0125-preview": "gpt-6.2-sol",
  "gpt-4-turbo-preview": "gpt-6.2-sol",
  "gpt-4-turbo-preview-completions": "gpt-6.2-sol",
  "gpt-4-32k": "gpt-6-luna",
  "gpt-4-32k-0314": "gpt-6-luna",
  "gpt-4-32k-0613": "gpt-6-luna",
  "gpt-4-vision-preview": "gpt-6-luna",
  "gpt-4-1106-vision-preview": "gpt-6-luna",
  "gpt-4.5-preview": "gpt-6-luna",
  "o1": "gpt-5.6-sol",
  "o1-pro": "gpt-5.6-sol",
  "o1-mini": "gpt-5.6-terra",
  "o1-preview": "gpt-6.2-sol",
  "o3-mini": "gpt-5.6-sol",
  "o4-mini": "gpt-5.6-terra",
  "gpt-5-chat-latest": "gpt-5.6-sol",
  "gpt-5.1-chat-latest": "gpt-5.6-sol",
  "gpt-5.2-chat-latest": "gpt-5.6-sol",
  "gpt-5.3-chat-latest": "gpt-5.6-sol",
  "chatgpt-4o-latest": "gpt-5.6-sol",
  "gpt-5-codex": "gpt-5.6-sol",
  "gpt-5.1-codex": "gpt-5.6-sol",
  "gpt-5.1-codex-max": "gpt-5.6-sol",
  "gpt-5.1-codex-mini": "gpt-5.6-terra",
  "gpt-5.2-codex": "gpt-5.6-sol",
  "codex-mini-latest": "gpt-5-codex-mini",
  "gpt-3.5-turbo-instruct": "gpt-5.6-terra",
  "babbage-002": "gpt-5.6-terra",
  "davinci-002": "gpt-5.6-terra",
  "o3-deep-research": "gpt-5.6-sol",
  "o4-mini-deep-research": "gpt-5.6-sol",
  "gpt-4o-search-preview": "gpt-5.6-terra",
  "gpt-4o-mini-search-preview": "gpt-5.6-terra",
};

export const DEFAULT_CHAT_MODEL = "gpt-6-luna";
const loggedRemaps = new Set<string>();
const withoutSnapshot = (model: string) => model.replace(/-\d{4}-\d{2}-\d{2}$/, "");

export function resolveChatModel(envValue?: string | null): string {
  if (!envValue?.trim()) return DEFAULT_CHAT_MODEL;
  const normalized = envValue.trim().toLowerCase();
  const replacement = Object.hasOwn(REPLACEMENTS, normalized)
    ? REPLACEMENTS[normalized]
    : REPLACEMENTS[withoutSnapshot(normalized)];
  if (!replacement || typeof replacement !== "string") {
    // Compatible endpoints can use case-sensitive custom IDs. Only normalize
    // the case of the known OpenAI families; whitespace is never part of an ID.
    return /^(?:gpt-\d|chatgpt-|o\d(?:-|$)|codex-)/.test(normalized) ? normalized : envValue.trim();
  }
  // One notice per replacement per server instance, shared by chat and vision.
  if (!loggedRemaps.has(replacement)) {
    loggedRemaps.add(replacement);
    console.info(`llm model remapped (retired id) -> ${replacement}`);
  }
  return replacement;
}

const NONE_EFFORT_MODELS = new Set([
  "gpt-6-luna", "gpt-6.1-terra", "gpt-6-sol",
  "gpt-5.6-luna", "gpt-5.6-terra", "gpt-5.6-sol", "gpt-5.6",
]);

export function chatCompletionParameters(
  model: string,
  { maxTokens, temperature = 0, json = false }: { maxTokens?: number; temperature?: number; json?: boolean } = {},
) {
  const family = withoutSnapshot(model.trim().toLowerCase());
  const reasoning = /^(?:gpt-(?:5|6)(?:[.-]|$)|o\d(?:-|$))/.test(family);
  const canDisableReasoning = NONE_EFFORT_MODELS.has(family);
  return {
    ...(reasoning
      ? {
        reasoning_effort: canDisableReasoning ? "none" : "low",
        ...(canDisableReasoning ? { temperature } : {}),
        // Completion tokens include hidden reasoning. The old 120-token reader
        // cap could exhaust that budget before producing any JSON with Sol.
        ...(maxTokens === undefined ? {} : { max_completion_tokens: canDisableReasoning ? maxTokens : Math.max(4096, maxTokens) }),
      }
      : { temperature, ...(maxTokens === undefined ? {} : { max_tokens: maxTokens }) }),
    ...(json ? { response_format: { type: "json_object" as const } } : {}),
  };
}

const LOGGABLE_MODELS = new Set([
  ...Object.values(REPLACEMENTS), ...NONE_EFFORT_MODELS,
  "gpt-6-astra", "gpt-6.1-sol", "gpt-6.2-astra",
  "gpt-4o-mini-tts", "tts-1", "tts-1-hd",
  "gpt-4o-mini-transcribe", "gpt-4o-transcribe", "whisper-1",
  "gpt-realtime-2.1-mini", "gpt-transcribe", "gpt-live-transcribe",
]);

export type ModelErrorType =
  | "invalid_request_error" | "authentication_error" | "permission_error"
  | "not_found_error" | "rate_limit_error" | "server_error" | "upstream_error"
  | "network_error" | "timeout_error" | "invalid_response" | "empty_response"
  | "refusal" | "incomplete_response";

// Categories come from our code, never an upstream error message/type string.
export function httpModelErrorType(status: number): ModelErrorType {
  if (status === 400 || status === 422) return "invalid_request_error";
  if (status === 401) return "authentication_error";
  if (status === 403) return "permission_error";
  if (status === 404) return "not_found_error";
  if (status === 408 || status === 504) return "timeout_error";
  if (status === 429) return "rate_limit_error";
  return status >= 500 ? "server_error" : "upstream_error";
}

export function transportModelErrorType(error: unknown): ModelErrorType {
  if (error instanceof Error && (error.name === "AbortError" || error.name === "TimeoutError")) return "timeout_error";
  return "network_error";
}

export function logModelFailure(
  operation: "llm" | "vision" | "TTS" | "STT",
  model: string,
  status: number | null,
  errorType: ModelErrorType,
) {
  const normalized = model.trim().toLowerCase();
  // Unknown compatible-provider names can contain arbitrary env data. Never
  // put that original value in a log, even when it is passed through upstream.
  const safeModel = LOGGABLE_MODELS.has(withoutSnapshot(normalized)) ? normalized : "custom-model";
  console.error(`${operation} request failed ${JSON.stringify({ status, model: safeModel, errorType })}`);
}
