import { z } from "zod";
import { parseJson } from "../../_shared";

export const runtime = "nodejs";

/**
 * A one-way postbox for playback diagnostics from the shopper's device.
 *
 * The silent-advisor bug lived only on the shopper's iPhone, invisible from
 * every test environment; what finally located it was a stray status code in
 * the server logs. This route makes that visibility deliberate: the client
 * reports which speech path fired — played, refused, fell back, went mute —
 * as event names and sizes ONLY. No audio, no utterance text, no identifiers
 * ever arrive here, and nothing is stored beyond the function log line.
 */
const ClientLogSchema = z.object({
  event: z.enum([
    "browser-voice-mute", "playback-error", "line-played", "speech-unavailable",
    "mic-stand-down", "mic-no-audio", "mic-silent", "transcribe-failed",
  ]),
  // Unknown keys are stripped. No client-supplied strings reach the log.
  detail: z.object({
    status: z.number().int().min(0).max(599).optional(),
    chars: z.number().int().min(0).max(1_000_000).optional(),
    bytes: z.number().int().min(0).max(10 * 1024 * 1024).optional(),
    ms: z.number().min(0).max(3_600_000).optional(),
    restarts: z.number().int().min(0).max(10_000).optional(),
    ios: z.boolean().optional(),
    preloaded: z.boolean().optional(),
    scripted: z.boolean().optional(),
    everHeard: z.boolean().optional(),
    level: z.boolean().optional(),
  }).optional(),
});

export async function POST(request: Request) {
  try {
    const input = await parseJson(request, ClientLogSchema);
    const detail = input.event === "transcribe-failed"
      ? { status: input.detail?.status, bytes: input.detail?.bytes, ms: input.detail?.ms }
      : input.detail ?? {};
    console.log("[voice-client]", input.event, JSON.stringify(detail));
  } catch {
    // Diagnostics are best-effort by definition; malformed ones just vanish.
  }
  return new Response(null, { status: 204 });
}
