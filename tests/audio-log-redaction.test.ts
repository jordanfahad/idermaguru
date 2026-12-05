import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/rate-limit", () => ({ DYNAMIC_SPEECH: {}, SCRIPTED_SPEECH: {}, TRANSCRIPTION: {}, rateLimit: () => null }));
import { POST as speech } from "../src/app/api/voice-agent/speech/route";
import { POST as transcribe } from "../src/app/api/voice-agent/transcribe/route";

const shopper = "private-shopper-phrase";
const fetchMock = vi.fn();
const speechRequest = () => new Request("http://localhost/api/voice-agent/speech", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text: shopper, language: "ar" }),
});
const transcribeRequest = () => new Request("http://localhost/api/voice-agent/transcribe?lang=ar", {
  method: "POST", headers: { "content-type": "audio/mp4" }, body: new ArrayBuffer(4096),
});

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", "unit-test-placeholder");
  vi.stubEnv("OPENAI_TTS_MODEL", undefined);
  vi.stubEnv("OPENAI_STT_MODEL", undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe.each([
  { operation: "TTS", model: "gpt-4o-mini-tts", handler: speech, request: speechRequest },
  { operation: "STT", model: "gpt-4o-mini-transcribe", handler: transcribe, request: transcribeRequest },
])("$operation failures", ({ operation, model, handler, request }) => {
  it("logs only status, model and a fixed category without reading an upstream body", async () => {
    const response = new Response(JSON.stringify({ error: { type: shopper, message: shopper } }), { status: 429 });
    const readText = vi.spyOn(response, "text");
    const readJson = vi.spyOn(response, "json");
    fetchMock.mockResolvedValueOnce(response);
    expect((await handler(request())).status).toBe(502);
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      `${operation} request failed ${JSON.stringify({ status: 429, model, errorType: "rate_limit_error" })}`,
    );
    expect(readText).not.toHaveBeenCalled();
    expect(readJson).not.toHaveBeenCalled();
  });

  it.each(["Error", "AbortError"])("does not log raw %s messages or names", async (name) => {
    const error = new Error(shopper);
    error.name = name;
    fetchMock.mockRejectedValueOnce(error);
    expect((await handler(request())).status).toBe(502);
    expect(console.error).toHaveBeenCalledExactlyOnceWith(
      `${operation} request failed ${JSON.stringify({ status: null, model, errorType: name === "AbortError" ? "timeout_error" : "network_error" })}`,
    );
  });
});

it("redacts malformed STT JSON", async () => {
  fetchMock.mockResolvedValueOnce(new Response(shopper));
  expect((await transcribe(transcribeRequest())).status).toBe(502);
  expect(console.error).toHaveBeenCalledExactlyOnceWith(
    'STT request failed {"status":200,"model":"gpt-4o-mini-transcribe","errorType":"invalid_response"}',
  );
});

it("reports an empty TTS stream", async () => {
  fetchMock.mockResolvedValueOnce(new Response(null));
  expect((await speech(speechRequest())).status).toBe(502);
  expect(console.error).toHaveBeenCalledExactlyOnceWith(
    'TTS request failed {"status":200,"model":"gpt-4o-mini-tts","errorType":"empty_response"}',
  );
});

it("preserves the TTS model, MP3 transport and no-store response", async () => {
  fetchMock.mockResolvedValueOnce(new Response("test audio"));
  const response = await speech(speechRequest());
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(fetchMock.mock.calls[0][0]).toBe("https://api.openai.com/v1/audio/speech");
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toMatchObject({ model: "gpt-4o-mini-tts", response_format: "mp3", input: shopper });
  expect(console.error).not.toHaveBeenCalled();
});

it("preserves the STT model, JSON transport and Arabic hint", async () => {
  fetchMock.mockResolvedValueOnce(Response.json({ text: shopper }));
  expect(await (await transcribe(transcribeRequest())).json()).toEqual({ text: shopper });
  expect(fetchMock.mock.calls[0][0]).toBe("https://api.openai.com/v1/audio/transcriptions");
  const form = fetchMock.mock.calls[0][1].body as FormData;
  expect(form.get("model")).toBe("gpt-4o-mini-transcribe");
  expect(form.get("response_format")).toBe("json");
  expect(form.get("language")).toBe("ar");
  expect(console.error).not.toHaveBeenCalled();
});
