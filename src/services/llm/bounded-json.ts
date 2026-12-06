import { chatCompletionParameters, resolveChatModel } from "@/lib/openai-models";

export type JsonCompletion = { data?: Record<string, unknown>; complete: boolean; timedOut: boolean };
/** One deadline covers connection, response headers, body and parsing. No fallback can pass a gate. */
export function boundedJson(prompt: string, input: unknown, maxTokens = 350) {
  const controller = new AbortController();
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout>;
  const failed = (): JsonCompletion => ({ complete: false, timedOut });
  const deadline = new Promise<JsonCompletion>(resolve => {
    timer = setTimeout(() => { timedOut = true; controller.abort(); resolve(failed()); }, 4_000);
  });
  const cancelled = new Promise<JsonCompletion>(resolve => controller.signal.addEventListener("abort", () => resolve(failed()), { once: true }));
  const work = (async (): Promise<JsonCompletion> => {
    const key = process.env.OPENAI_COMPATIBLE_API_KEY || process.env.OPENAI_API_KEY;
    if (!key) return failed();
    try {
      const model = resolveChatModel(process.env.OPENAI_COMPATIBLE_MODEL);
      const response = await fetch(process.env.OPENAI_COMPATIBLE_BASE_URL ?? "https://api.openai.com/v1/chat/completions", {
        method: "POST", signal: controller.signal,
        headers: { authorization: `Bearer ${key}`, "content-type": "application/json" },
        body: JSON.stringify({ model, ...chatCompletionParameters(model, { maxTokens, json: true }), messages: [
          { role: "system", content: prompt }, { role: "user", content: JSON.stringify(input) },
        ] }),
      });
      if (!response.ok) return failed();
      const payload = await response.json();
      const choice = payload?.choices?.[0];
      let data: unknown;
      try { data = JSON.parse(choice?.message?.content ?? ""); } catch { return failed(); }
      if (!data || typeof data !== "object" || Array.isArray(data)) return failed();
      return { data: data as Record<string, unknown>, complete: choice?.finish_reason === "stop" && !choice?.message?.refusal, timedOut: false };
    } catch { return failed(); }
  })();
  return {
    result: Promise.race([work, deadline, cancelled]).finally(() => clearTimeout(timer)),
    cancel: () => controller.abort(),
  };
}
