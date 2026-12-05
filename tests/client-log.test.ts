import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "../src/app/api/voice-agent/client-log/route";

beforeEach(() => vi.spyOn(console, "log").mockImplementation(() => {}));
afterEach(() => vi.restoreAllMocks());

/**
 * The diagnostics postbox exists to make on-device playback failures visible
 * in the server logs. It must accept the events the client sends and shrug at
 * anything else — a diagnostics endpoint that can itself error would add a
 * failure mode to the thing it is meant to observe.
 */
describe("client diagnostics postbox", () => {
  const send = (body: string) =>
    POST(
      new Request("http://localhost/api/voice-agent/client-log", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body,
      }),
    );

  it("accepts a well-formed playback event", async () => {
    const response = await send(JSON.stringify({ event: "line-played", detail: { chars: 42, ios: true } }));
    expect(response.status).toBe(204);
    expect(console.log).toHaveBeenCalledExactlyOnceWith("[voice-client]", "line-played", '{"chars":42,"ios":true}');
  });

  it("accepts an event with no detail", async () => {
    const response = await send(JSON.stringify({ event: "browser-voice-mute" }));
    expect(response.status).toBe(204);
  });

  it("swallows garbage without erroring", async () => {
    expect((await send("not json")).status).toBe(204);
    expect((await send(JSON.stringify({ nonsense: true }))).status).toBe(204);
    expect((await send(JSON.stringify({ event: "x", detail: { text: "a".repeat(9000) } }))).status).toBe(204);
    expect(console.log).not.toHaveBeenCalled();
  });

  it.each(["browser-voice-mute", "playback-error", "line-played", "speech-unavailable", "mic-stand-down", "mic-no-audio", "mic-silent"])(
    "keeps the existing client event %s", async (event) => {
      const detail = { chars: 12, bytes: 4096, ms: 42.5, restarts: 1, ios: true, preloaded: false, scripted: true, everHeard: false, level: true };
      expect((await send(JSON.stringify({ event, detail }))).status).toBe(204);
      expect(console.log).toHaveBeenCalledExactlyOnceWith("[voice-client]", event, JSON.stringify(detail));
    },
  );

  it("strips arbitrary keys, nested payloads, strings and identifiers", async () => {
    const sensitive = "private-shopper-phrase";
    await send(JSON.stringify({ event: "mic-silent", text: sensitive, detail: {
      chars: 12, ios: true, text: sensitive, [sensitive]: 123, sessionId: sensitive, nested: { text: sensitive },
    } }));
    expect(console.log).toHaveBeenCalledExactlyOnceWith("[voice-client]", "mic-silent", '{"chars":12,"ios":true}');
  });

  it.each([
    { event: "private-shopper-phrase" },
    { event: "line-played", detail: { chars: "private-shopper-phrase" } },
    { event: "line-played", detail: { ios: "true" } },
    { event: "line-played", detail: { chars: -1 } },
    { event: "line-played", detail: { chars: 1e100 } },
  ])("silently drops unrecognised events and invalid known fields", async (body) => {
    expect((await send(JSON.stringify(body))).status).toBe(204);
    expect(console.log).not.toHaveBeenCalled();
  });
});
