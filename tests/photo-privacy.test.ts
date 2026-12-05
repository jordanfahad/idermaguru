import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const writes = vi.hoisted(() => ({
  file: vi.fn(), directory: vi.fn(), row: vi.fn(), storage: vi.fn(), analytics: vi.fn(),
}));

vi.mock("node:fs/promises", async (original) => ({
  ...await original<typeof import("node:fs/promises")>(),
  writeFile: writes.file, appendFile: writes.file, mkdir: writes.directory,
}));
vi.mock("node:fs", async (original) => ({
  ...await original<typeof import("node:fs")>(),
  writeFile: writes.file, writeFileSync: writes.file,
  appendFile: writes.file, appendFileSync: writes.file,
  createWriteStream: writes.file,
}));
vi.mock("@/server/db", () => ({
  getPrisma: () => ({ uploadedImage: { create: writes.row } }),
}));
vi.mock("@/lib/tenant-context", () => ({
  withTenant: (_tenant: string, action: (tx: unknown) => unknown) => action({
    uploadedImage: { create: writes.row }, consentRecord: { create: writes.row },
  }),
}));
vi.mock("@/lib/supabase/server", () => ({
  getSupabaseAdmin: () => ({
    storage: { from: () => ({ upload: writes.storage, update: writes.storage }) },
    from: () => ({ insert: writes.row, upsert: writes.row }),
  }),
}));
vi.mock("@/services/analytics", () => ({ trackEvent: writes.analytics }));
vi.mock("@/lib/rate-limit", () => ({ PHOTO_REVIEW: {}, rateLimit: () => null }));

import { POST as retiredUpload } from "../src/app/api/upload-image/route";
import { POST as reviewPhoto } from "../src/app/api/voice-agent/vision/route";

const image = `data:image/png;base64,${Buffer.from("test photo bytes ".repeat(8)).toString("base64")}`;
const fetchMock = vi.fn();

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubGlobal("fetch", fetchMock);
  vi.stubEnv("OPENAI_COMPATIBLE_API_KEY", "test-only-photo-key");
  vi.stubEnv("OPENAI_VISION_MODEL", undefined);
});

afterEach(() => {
  for (const write of Object.values(writes)) expect(write).not.toHaveBeenCalled();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function request(photo = image) {
  return new Request("http://localhost/api/voice-agent/vision", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ image: photo, language: "en" }),
  });
}

describe("photos are never persisted", () => {
  it.each(["true", "false"])("retires legacy uploads even when consent is %s", async (accepted) => {
    const body = new FormData();
    body.set("accepted", accepted);
    body.set("sessionId", "test-session");
    body.set("image", new File(["private photo"], "skin.png", { type: "image/png" }));
    const upload = new Request("http://localhost/api/upload-image", { method: "POST", body });
    const parse = vi.spyOn(upload, "formData");
    const handler: (request: Request) => Promise<Response> = retiredUpload;
    const response = await handler(upload);
    expect(response.status).toBe(410);
    expect(await response.json()).toEqual({
      error: "Photo uploads are no longer available here. Use the advisor's optional photo review.",
    });
    expect(parse).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reviews a photo in memory and returns only cosmetic observations", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: JSON.stringify({
      subject: "face", usable: true, refer: false,
      observations: ["dryness on the cheeks"], concerns: ["dryness"], skinType: "dry",
    }) } }] }));
    const response = await reviewPhoto(request());
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      usable: true, refer: false, observations: ["dryness on the cheeks"],
      concerns: ["dryness"], skinType: "dry", bodyArea: "face",
    });
    expect(fetchMock).toHaveBeenCalledOnce();
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent.messages[1].content[1].image_url.url).toBe(image);
  });

  it("preserves the clinician referral without storing the photo", async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: JSON.stringify({
      subject: "face", usable: true, refer: true, observations: ["ignored"], concerns: [],
    }) } }] }));
    const response = await reviewPhoto(request());
    expect(await response.json()).toEqual({ usable: true, refer: true, observations: [], concerns: [] });
  });

  it("rejects an unsupported image without sending or saving it", async () => {
    const response = await reviewPhoto(request(image.replace("image/png", "image/gif")));
    expect(response.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not persist or log an upstream response that echoes image bytes", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(new Response(image, { status: 502 }));
    const response = await reviewPhoto(request());
    expect(response.status).toBe(502);
    expect(log).toHaveBeenCalledExactlyOnceWith('vision request failed {"status":502,"model":"gpt-6-luna","errorType":"server_error"}');
  });

  it("does not log photo bytes embedded in a JSON parsing exception", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(new Response(image, { status: 200 }));
    const response = await reviewPhoto(request());
    expect(response.status).toBe(502);
    expect(log).toHaveBeenCalledExactlyOnceWith('vision request failed {"status":200,"model":"gpt-6-luna","errorType":"invalid_response"}');
  });

  it.each([
    [undefined, "gpt-6-luna", "none", 400],
    ["GPT-4O-MINI-2024-07-18", "gpt-6-luna", "none", 400],
    ["gpt-5-mini", "gpt-6.1-terra", "none", 400],
    ["gpt-5-2025-08-07", "gpt-6.2-sol", "low", 4096],
    ["gpt-4.1-nano", "gpt-5.6-luna", "none", 400],
  ])("sends a compatible image request for %s", async (configured, model, effort, tokens) => {
    vi.spyOn(console, "info").mockImplementation(() => {});
    vi.stubEnv("OPENAI_VISION_MODEL", configured);
    fetchMock.mockResolvedValueOnce(Response.json({ choices: [{ message: { content: '{"usable":false}' } }] }));
    expect((await reviewPhoto(request())).status).toBe(200);
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body);
    expect(sent).toMatchObject({ model, reasoning_effort: effort, max_completion_tokens: tokens, response_format: { type: "json_object" } });
    expect(sent).not.toHaveProperty("max_tokens");
    if (effort === "low") expect(sent).not.toHaveProperty("temperature");
    else expect(sent.temperature).toBe(0.2);
    expect(sent.messages[1].content[1].image_url.url).toBe(image);
  });

  it.each(["bad json", "null", "[]"])("logs an invalid model JSON result once (%s)", async (content) => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockResolvedValueOnce(Response.json({ choices: [{ message: { content } }] }));
    expect((await reviewPhoto(request())).status).toBe(502);
    expect(log).toHaveBeenCalledExactlyOnceWith('vision request failed {"status":200,"model":"gpt-6-luna","errorType":"invalid_response"}');
  });

  it("logs a transport failure without its photo-bearing exception", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    fetchMock.mockRejectedValueOnce(new Error(image));
    expect((await reviewPhoto(request())).status).toBe(502);
    expect(log).toHaveBeenCalledExactlyOnceWith('vision request failed {"status":null,"model":"gpt-6-luna","errorType":"network_error"}');
  });
});
