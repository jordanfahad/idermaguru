# Advisor data audit, 2026-12-06

Task: `dg-small-fixes2-20261206`. This is a source audit of the voice advisor, its reachable data services, the retired legacy photo endpoint, and public consultation snapshots. No production settings, data, logs or credentials were inspected. Tests used mocked providers and storage.

The normal voice flow has no application code that saves shopper messages, recordings, transcripts or photos to a database, disk or Supabase, or publishes them as consultation snapshots. It does send data to AI providers, write playback diagnostics to logs, and cache fixed scripted speech. Error logs and the permissive diagnostic endpoint need separate consideration below.

| Surface | Data and destination | Source evidence |
| --- | --- | --- |
| Voice conversation | Text and extracted slots travel in the POST body. Replies and slots return to the browser. No conversation insert, analytics event or snapshot write is present in this route. Its merchant and catalogue services perform lookups, not conversation writes. | `src/components/voice-agent.tsx:1177`; `src/app/api/voice-agent/route.ts:101`, `:157`, `:990`, `:1018`, `:1414`; `src/services/catalog.ts:11`, `:52`; `src/services/merchant-domains.ts:65` |
| Browser conversation state | Turns and slots live in React state and refs. The persisted browser values found here are wishlist product IDs and the consent choice, not transcripts or photographs. | `src/components/voice-agent.tsx:446`, `:519`, `:886`, `:2195`; `src/components/concierge-consultation.tsx:98`, `:106` |
| Voice recording and transcription | Audio is read into an ArrayBuffer and sent to OpenAI in multipart form data. The transcript returns as JSON. No file, storage bucket, database row or analytics write appears in this handler. | `src/app/api/voice-agent/transcribe/route.ts:36`, `:49`, `:56`, `:68` |
| Personalized speech | Text is sent to OpenAI for audio synthesis. POST responses use `no-store`, and the personalized branch returns before the speech-cache write. Client audio object URLs are temporary browser memory. | `src/app/api/voice-agent/speech/route.ts:117`, `:134`, `:137`, `:216`; `src/components/voice-agent.tsx:1040`, `:1071`, `:1151` |
| Scripted speech | The server Map and public browser/CDN caching hold only fixed script audio. GET accepts text only from the script allowlist. This is stored/cached audio, but not a shopper recording or personalized transcript. | `src/app/api/voice-agent/speech/route.ts:25`, `:73`, `:146`, `:156`, `:230` |
| Optional photo review | The camera makes an in-memory JPEG data URL. The vision route sends it directly to OpenAI and returns cosmetic observations or a clinician referral. It does not write image bytes or create image records. | `src/components/voice-agent.tsx:1975`, `:1982`; `src/app/api/voice-agent/vision/route.ts:77`, `:94`, `:108`, `:153`, `:174`, `:177` |
| Legacy photo upload | The endpoint now returns HTTP 410 without parsing the request. Both legacy photo controls and the disk-writing helper are removed. The consent-gated voice advisor remains the photo route. | `src/app/api/upload-image/route.ts:3`; `src/components/skin-advisor-widget.tsx`; `src/components/live-consultation-search.tsx`; `tests/photo-privacy.test.ts` |
| Historical image metadata | The old delete endpoint can mark a previously existing uploaded-image row deleted. Session export still includes existing image metadata. No historical bytes or rows were inspected, migrated or deleted in this task. | `src/app/api/upload-image/[id]/route.ts:16`, `:24`; `src/app/api/session/export/route.ts:24` |

## Logs and proposed follow-up

The current browser sends event names and numerical/boolean playback details, such as character counts, audio size and elapsed time. It does not send full utterances in these diagnostic calls: `src/components/voice-agent.tsx:30`, `:944`, `:1077`, `:1099`, `:1102`, `:1554`, `:1582`, `:1620`.

The server logs the entire submitted diagnostic object at `src/app/api/voice-agent/client-log/route.ts:24`. Its schema at line 16 accepts arbitrary event strings and detail strings of up to 200 characters. A caller could therefore supply text for logging even though the present UI does not do so. No evidence of normal full-utterance logging was found in the reviewed client.

STT and TTS failure paths log up to 300 characters of upstream response text and raw exception objects: `src/app/api/voice-agent/transcribe/route.ts:63`, `:70`; `src/app/api/voice-agent/speech/route.ts:125`, `:161`. Such errors could echo submitted content. Actual production error contents and log retention are unknown.

A local regression test demonstrated that the vision handler previously logged the beginning of a malformed upstream response in its JSON exception. That detail is now suppressed at `src/app/api/voice-agent/vision/route.ts:189`, so the photo privacy statement does not depend on an upstream error's contents. The non-OK vision response already logs only its status at line 117. Tests cover both paths without sending a real photo or using a paid provider.

Proposed only for a separate task: allowlist diagnostic events and numeric/boolean fields; drop arbitrary diagnostic strings; log operation, status and a bounded error category instead of STT/TTS response bodies or raw exceptions. This report does not implement those logging changes.

## Public consultation snapshots

`src/lib/flags.ts:13` enables snapshots only for the exact value `true`. With the flag off, the recent endpoint returns an empty list and rejects POST before reading the body (`src/app/api/live-consultations/recent/route.ts:32`, `:68`), and snapshot result pages are unavailable (`src/app/(site)/recommendations/[slug]/page.tsx:19`, `:38`). The task supplied a production observation that this flag is off; this audit did not independently query production.

If enabled, unauthenticated recent-list GET exposes `slug`, `title`, `concern`, `skin_type`, `summary`, and `created_at` (`src/app/api/live-consultations/recent/route.ts:50`). POST stores those fields plus routine steps, timing, product IDs, reasons, embedded product information, safety advice and SEO title/description (line 87). The embedded product schema at line 8 includes catalogue image URLs, product URLs, prices, category, routine slot, safety, variant ID and inventory/discovery metadata. These are product details, not photos captured by the voice advisor.

The public result page displays title, summary, routine steps, product names/images, reasons, timing, price, shop links and safety advice (`src/app/(site)/recommendations/[slug]/page.tsx:49`, `:60`, `:89`), with SEO/Open Graph title and description (line 26). It does not display a voice transcript. The voice component and voice endpoints do not call the snapshot API. The legacy form does, only when the server flag is enabled after this change (`src/components/live-consultation-search.tsx:381`, `:396`). Its previously unused `footerCopy` strings now render only with that flag (line 921).

## Remaining verification limits

The text-provider router can select Anthropic when configured, and its OpenAI-compatible endpoint is configurable (`src/services/llm/provider.ts:192`, `:211`, `:212`, `:262`, `:471`). The requested existing disclosure names OpenAI. Which providers are enabled in production was not inspected; the lead can reconcile that configuration with the disclosure. Photo, STT and TTS routes explicitly target OpenAI in the reviewed code.

The incoming `q` parameter can contain shopper text (`src/app/(site)/live-consultation-1/page.tsx:25`). It remains in the URL/browser history by design. Hosting access logs, browser speech-recognition services and AI-provider retention are outside this source audit. No live retention or training-policy claim is established by these code checks.
