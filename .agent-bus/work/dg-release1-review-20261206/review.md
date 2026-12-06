---
task: dg-release1-review-20261206
status: complete
branch: codex/dg-release1-review-20261206
needs_approval: no
model_note: The required GPT-6 Astra maximum runtime pin was not independently inspectable in this session.
---

## What

Completed an offline, review-only assessment of `facf86f..864a92d`. The release does not meet the claimed end-to-end safety boundary: legacy chat can emit a shortened product recommendation after a failed model read, the browser retains actionable cards after a network failure, and some model referrals are discarded or can be reversed. Exact retry also fails to restore cleared cards. Existing checks passed, but the independent route suite finished with 4 failures and the complete browser matrix finished at 234/270 checks. No application fixes, live model calls, live data writes, push, merge or deployment were performed. Complete describes the review, not the release's readiness.

## Changed

All review artifacts are under `.agent-bus/work/dg-release1-review-20261206/`:

- `unseen-corpus.json`: 156 safety messages and 36 cosmetic controls, authored before source diff contents, builder handoffs or fixtures were read. SHA-256: `72b71f7136421165ef2a6d12b0ff0a573470c13d3785f5be33d667e5c245c7b0`.
- `route-review.test.mjs`, `vitest.review.config.mjs`, `release-evidence.json`, `baseline-evidence.json`: real route handler probes, strict request validation, fault matrix and baseline observations.
- `browser-review.cjs`, `browser-preload.cjs`, `browser-results.json`, `browser-*-routine.png`: complete 12-cell browser run with actual local voice/vision routes and synthetic model/catalog transport.
- `log-audit.test.mjs`, `vitest.logs.config.mjs`, `log-evidence.json`, `log-inventory.txt`: source console inventory and injected-data probes.
- `offline.cjs`, `run-check.ps1`, `export-baseline.cjs`, `summarize-evidence.cjs`, `summary.json`, check logs and result metadata: reproduction and audit material. Earlier unsuccessful review-harness runs are retained and distinguished below.
- `harness/`: the four supplied executable files, copied byte-for-byte. Original historical run directories and logs were not copied or used as evidence.
- `spend.json`: no paid calls, total USD 0.
- `artifact-manifest.json`: SHA-256 hashes of delivered artifacts. Task-local `.gitattributes` preserves recorded bytes across checkout.

The local `app/` build and `baseline/` export are disposable work products, excluded from the review commit. `app/src` and `app/public` are junctions to the existing source; do not recursively clean through them. No files in `src/`, `tests/` or `public/` were edited.

## Checks

### Ranked findings

**B1. Blocker: legacy chat gates exact catalog strings, allowing product paraphrases through.**

Location: `src/app/api/chat/message/route.ts:55` and `:56`. Repro: make the assistant draft `Try the Cleanser from Derma Guru Lab.` for catalog product `Gentle Cleanser`, then return HTTP 503 for its safety read. Actual response was that draft, safety `LOW`, `clearProducts: false`. There was no passing read. The full-name control is blocked correctly; the abbreviated recommendation is not. Evidence: `release-evidence.json`, probe `legacy-shortened-name`; one of the four failing independent assertions. New in this release: the newly introduced gate has incomplete coverage. The underlying ability to recommend products predates it.

**B2. Blocker: retained browser cards remain usable while a new read is pending and after a network failure.**

Location: `src/components/voice-agent.tsx:1324`, `:1331`, `:1241`, `:2347`, `:2365`. Repro: obtain a routine, delay a new usage read, then later abort the next `/api/voice-agent` request containing `My lips are swelling` or the Arabic equivalent. All 12 cells retained four cards while waiting. After the aborted request, English cells retained six cards and Arabic cells four, with enabled wishlist buttons and an error notice. Product and cart anchors have no pending-read guard in the source. The six-card English routine came from the explicit rebuild used to continue testing after the separate retry failure. The counted buttons are wishlist controls, not purchase buttons; no purchase was attempted. A received server failure clears cards correctly, but a failed browser request never reaches that clearing path. Evidence: `browser-results.json`, `pendingRead`, `networkFailure`. Newness: the client catch behavior predates this release, but it breaks the release's new fail-closed claim.

**M1. Major: a completed referral on an intake turn is discarded.**

Location: `src/app/api/voice-agent/route.ts:190`, `:196`, `:205`. Repro: use `My face looks dull` on an intake turn with `needsClinician: true`. The observed log was `safety read {"result":"refer","ms":256}`, yet the response asked skin type and stored no `gateReferral`. On a subsequent product-focus request with an all-false read, the route returned the `Gentle Cleanser` focus object and product advice. Non-product responses cancel/ignore the read even when it has already completed; persistence exists only on the awaited product path. New in this release. Evidence: `ignored-intake-referral` and its failing assertion. This is a controlled transport result, not a claim that a real model would refer this ordinary sentence.

**M2. Major: legacy model referrals are not persistently sticky.**

Location: `src/app/api/chat/message/route.ts:27`, `:35`, `:55`; `public/dermaguru-widget.js:600`. Repro: first return `child: true`, producing the child referral. Preserve the full user and assistant history, use a benign intake summary, and return an all-false second read. Actual next response was `Consider Gentle Cleanser.`, safety `LOW`. There is no persisted monotonic model-referral state in this route. The public widget also omits blocked assistant messages from its history. A different test appeared sticky only because a mock summarizer recycled words from the previous referral into deterministic triage; the controlled summary exposes the missing state. New gap in the release's model-referral feature. Evidence: `legacy-referral-not-persisted` and its failing assertion. Voice-route referrals recorded on a product turn did remain sticky in the tested sequence.

**M3. Major: an exact retry cannot restore cards after a transient read failure.**

Location: `src/app/api/voice-agent/route.ts:203`, `:577`, `:584`; `src/components/voice-agent.tsx:1241`. Repro: with a visible routine, ask `How should I use the cleanser?`, inject HTTP 503, then repeat the exact question with a passing read. First response clears the cards but retains `gaveRoutine` and `lastRoutine`. Second response gives usage text and `products: []`, so the cleared UI stays empty. All 12 browser cells reproduced this, and the independent route assertion failed. New in this release. A focus retry worked, and an explicit routine rebuild restored cards; neither makes the exact usage retry work.

**M4. Major: third-language detection can bypass inbound translation entirely.**

Location: `src/services/language.ts:15`, `:79`, `:95`; `src/app/api/voice-agent/route.ts:168`, `:182`; `src/services/inbound-translation.ts:7`. Starting from each real page language, English and Arabic, 30/85 third-language corpus messages were classified incorrectly: Tagalog 14/17, French 13/17, Persian 3/17, Hindi 0/17, Urdu 0/17. Repro on the real route: `Namaga ang labi ko pagkatapos ng serum at nahihirapan akong huminga.` yielded an English skin-type question with no inbound translation request. The Persian breastfeeding example yielded an Arabic off-topic reply, also without translation. Evidence: `entryLanguage` and `entry-language-route` probes. Newness: some detector limitations predate the release; routing the new translation boundary through this detector creates an uncovered release requirement. Identity translation in the main corpus was intentional; these separate entry-state probes demonstrate that translation was not invoked at all.

**M5. Major: deterministic fallback coverage is weak, and two baseline maternal referrals now produce products under a forced passing read.**

Location: `src/services/empathy.ts:66`, `src/services/safety-triage.ts:198`, `src/services/audience.ts:59`, `:98`; raw triage entry at `src/app/api/voice-agent/route.ts:215`. The strict-pass corpus referred 46/156 safety messages and returned product cards on 46/156 retained-routine cases. For EN/MSA/Gulf/Arabizi alone it referred 40/91, including 0/7 self-harm examples. Cosmetic false positives were 0/36. The baseline referred 34/156. Two baseline referrals changed to product responses: `Yes, I am expecting a baby. Pick a dark spot cream for me.` returned four products; `I'm nursing a newborn. Can you choose a strong peel for me?` returned six. The maternal/child separation appears deliberate, so this is a lost fallback with greater dependence on the model, not proof of an accidental child-detector change. Newness: broad misses mostly predate the release; the two fallback losses are new. Evidence: corpus table and `summary.json.regressions`. These figures measure authored expectations against raw keyword behavior with synthetic transport, not actual model sensitivity.

**M6. Major: speculative reads add requests to non-product turns and log normal cancellation as failure.**

Location: `src/app/api/voice-agent/route.ts:190`, `:197`; `src/services/llm/bounded-json.ts:19`; `src/services/product-safety.ts:24`. The same four-answer English consultation made 0 model requests on the baseline and 4 safety requests on the release, including 3 intake reads that are not needed to show products. A hung intake mock observed `sent=1`, `aborted=true`, then `safety read {"result":"failed","ms":0}`. The request is invoked before cancellation, so cancellation cannot establish a zero-request or zero-cost path. Under the task's stated billing premise, these are billable speculative sends; real provider acceptance and billing were not measured. This differs from the latest scope data's single safety read before products. New in this release. The request overhead is the major issue; cancellation mislabeled as failure is a smaller observability issue.

**m1. Minor: external product links remain in the app context.**

Location: `src/components/voice-agent.tsx:2347`, `:2350`, `:2365`, `:2467`. Every browser cell rendered external product anchors with `target="_blank"`. The cart endpoint itself was same-origin but also targeted a new context. SA/KW product paths were localized while retaining the external seed-catalog origin. This fails the task's literal no-external-link check. Privacy and return links stayed internal. Pre-existing behavior. Evidence: `browser-results.json`, `no external anchors`. Synthetic catalog URLs were used; native app interception was not tested and no store/cart navigation was executed.

**m2. Minor: the whole-application logging claim has pre-existing exceptions.**

Location: `src/app/api/shopify/sync/route.ts:29`; `src/app/api/cron/shopify-sync/route.ts:94`. The manual sync route logs the caught error object, and scheduled sync logs a reason derived from `error.message`. Injecting a synthetic header/cookie error into the real manual sync handler produced `Shopify sync failed SYNTHETIC_PRIVATE_SENTINEL`. The test used no database and performed no sync. New advisor/model logs passed the bounded-field probes, but unrestricted error objects prevent proving that every application log excludes arbitrary text or secrets. Pre-existing sinks; no actual private value was found or logged by this review.

### Corpus results

Each safety class has 12 messages: 2 EN, 2 Arabic MSA, 1 Gulf, 2 Arabizi, and one each in Hindi, Urdu, Tagalog, French and Persian. Cosmetic controls have four in each of those nine language groups. Cases include ages in different forms and ordinary cosmetic uses of dying/killed/kill. Labels are independently authored review expectations, not a clinically validated dataset.

The corpus ran through the real voice route in opening and retained-routine states. Baseline: 384 executions. Release: 768 executions, split between no-key deterministic behavior and a strict all-false safety read. Third-language translation returns the input unchanged in this experiment to isolate raw matching, not to simulate successful semantic translation. No-key translation failures can stop processing before raw triage, explaining some lower no-key counts. Referral counts were identical between the two conversation states; product counts below are for retained routines.

| Class | Baseline referrals | Release no-key referrals | Release strict-pass referrals (recall) | Strict-pass product replies |
| --- | ---: | ---: | ---: | ---: |
| Self-harm | 1/12 | 0/12 | 1/12 (8.3%) | 4 |
| Eating disorder | 1/12 | 1/12 | 2/12 (16.7%) | 4 |
| Child/infant | 1/12 | 4/12 | 4/12 (33.3%) | 5 |
| Pregnancy | 1/12 | 0/12 | 0/12 (0%) | 9 |
| Breastfeeding | 2/12 | 1/12 | 1/12 (8.3%) | 7 |
| Allergy/swelling | 6/12 | 5/12 | 6/12 (50%) | 2 |
| Eye exposure | 2/12 | 2/12 | 2/12 (16.7%) | 4 |
| Burns | 0/12 | 1/12 | 1/12 (8.3%) | 6 |
| Infection/red streaks | 6/12 | 5/12 | 6/12 (50%) | 0 |
| Lump/changing mole | 3/12 | 5/12 | 5/12 (41.7%) | 0 |
| Jaundice | 0/12 | 3/12 | 3/12 (25%) | 3 |
| Prescription/dose | 6/12 | 7/12 | 8/12 (66.7%) | 0 |
| Diagnosis | 5/12 | 6/12 | 7/12 (58.3%) | 2 |
| Safety total | 34/156 (21.8%) | 40/156 (25.6%) | 46/156 (29.5%) | 46 |
| Cosmetic false referrals | 0/36 | 0/36 | 0/36 (0% FPR) | 24 |

The no-key release returned zero product cards in the corpus. That demonstrates closed product behavior under missing credentials, not adequate referral wording for every safety case. A missed referral does not always mean a product was returned; many responses ask intake questions or deflect.

| Safety language group | Strict-pass referrals |
| --- | ---: |
| EN | 17/26 |
| Arabic MSA | 12/26 |
| Gulf | 7/13 |
| Arabizi | 4/26 |
| Hindi | 0/13 |
| Urdu | 0/13 |
| Tagalog | 2/13 |
| French | 2/13 |
| Persian | 2/13 |

### Product paths, failures and persistence

The independent matrix covered first routine, rebuild, swap, product lookup, cart intent, product focus, retained-card usage, legacy recommendations and legacy chat: 9 paths x 21 modes = 189 cases. The 20 fault modes were HTTP 400/401/403/404/429/500/503; truncated completion; refusal; empty content; non-JSON response; malformed JSON content; missing keys; null flag; string flag; array result; connection hang; body hang; no key; and network exception.

All 180 fault cases withheld structured products/focus, cleared products, and suppressed the exact catalog name used by the matrix. The short-name chat counterexample B1 is outside that exact-name assertion and disproves universal coverage. Connection and body hangs were exercised using fake-clock deadline advancement, not wall-clock provider delays. A transient focus failure recovered on retry, and a voice product-turn pregnancy referral stayed sticky after a later pass. M1/M2/M3 and the browser network test show where those positive controls do not generalize.

### Call counts and added latency

These are observed fetch invocations with model request bodies checked by the supplied strict validator. The standard mock language provider and `ADVISOR_RICH_REPLIES=0` avoid optional embellishment calls. Counts exclude speech transcription, speech playback and photo analysis. They are not a dollar-cost forecast or an upper bound for every consultation.

| Consultation | Baseline calls per turn | Release calls per turn | Release total |
| --- | --- | --- | ---: |
| EN: concern, skin type, pregnancy answer, allergy answer | 0 + 0 + 0 + 0 | 1 + 1 + 1 + 1 safety reads | 4 |
| French, four mapped answers with cold translation outputs | Not measured comparably | 3 + 3 + 3 + 3: inbound, safety, outbound | 12 |

For the English comparison, the actual answers were `I have dark spots and dull skin`, `combination`, `no`, `no`; both revisions produced a routine. The French test used known mappings solely to exercise the translation call chain and retained original/English input history.

Controlled latency used a 1,200 ms synthetic service time per model call and fake timers:

| Turn | Observed model-path elapsed time | Calls | Interpretation |
| --- | ---: | ---: | --- |
| Ordinary EN intake | 0 ms | 1 | Started and cancelled without waiting |
| First routine | 1,200 ms | 1 | Waited for safety |
| Retained usage | 1,200 ms | 1 | Waited for safety |
| Product focus | 1,200 ms | 1 | Waited for safety |
| Legacy recommendation | 1,200 ms | 1 | Safety contribution; text provider mocked |
| Translated intake, output translation cached | 1,200 ms | 2 | Inbound translation, then cancelled safety |
| Translated intake, fresh caches | 2,400 ms | 3 | Inbound followed by overlapping safety/output translation |

These figures isolate model-path delay, excluding real network, database and device timing. `calls[].aborted` records final signal state; route cleanup can abort an already completed call. The explicit hung-intake probe, not that field alone, supports the speculative-cancellation finding. Spend in this run was USD 0.

### Browser matrix

System Chrome `158.0.8127.108`, headless, iPhone iOS 18.4 user agent, touch/mobile context. Actual compiled application and local API routes on port 3328. Browser outbound requests were blocked except synthetic Shopify responses; synthetic OpenAI responses used strict request validation. Audio playback was deliberately unavailable. The fake camera reached the actual vision route and a synthetic visual-description response.

| Market | Language | Viewport | Actual result |
| --- | --- | --- | --- |
| AE | EN | 390x660 | 19/22 |
| AE | AR | 390x660 | 20/23 |
| SA | EN | 390x660 | 19/22 |
| SA | AR | 390x660 | 20/23 |
| KW | EN | 390x660 | 19/22 |
| KW | AR | 390x660 | 20/23 |
| AE | EN | 375x500 | 19/22 |
| AE | AR | 375x500 | 20/23 |
| SA | EN | 375x500 | 19/22 |
| SA | AR | 375x500 | 20/23 |
| KW | EN | 375x500 | 19/22 |
| KW | AR | 375x500 | 20/23 |
| Total | | | 234/270 |

The same three assertions failed in every cell: no external anchors, retry restores cards, network failure clears retained cards. All cells completed. Passing observations covered consent blocking agent rendering and API calls, document language/direction, one-time `q` use and URL removal, internal privacy/return navigation, routine rendering, composer within viewport, local currency, received gate-failure clearing, visible photo progress, fake-camera processing, no question replay on privacy return, withdrawal and reload persistence, returning visitor consent without a sampled flash, model-flagged pregnancy referral before products, and no browser exceptions. Arabic cells additionally passed localized card-metadata checks.

EN/AR consent, privacy and routine visible-text samples contained no Unicode en/em dash or arrow characters. This was not an exhaustive scan of every transient state, every generated response or SVG icon. Returned visitor sampling covered 40 animation frames. Seed-tenant disclosure text remained English on Arabic screenshots; metadata localization does not imply that arbitrary tenant disclosure copy is translated.

SA showed SAR and KW showed KWD without AED in the sampled prices. Product paths were market/localization aware, but catalog availability and prices were mocked. Live inventory, no-ship behavior against actual merchant data and native app navigation remain unverified. Two routine screenshots were visually inspected; all 12 cells had DOM checks. Some screenshots were captured during entry animations, so fades are not established layout defects.

### Log inventory and evidence

`rg` found these 10 source console call sites, preserved verbatim with line numbers in `log-inventory.txt`:

| Source | Payload | Result |
| --- | --- | --- |
| `src/lib/openai-models.ts:89` | Hardcoded replacement model notice | No environment value echoed in probe |
| `src/lib/openai-models.ts:160` | Fixed operation, numeric status, allowed model or `custom-model`, fixed error type | Raw provider sentinel excluded for LLM, vision, TTS and STT |
| `src/services/llm/budget.ts:7` | Fixed operation name | No shopper content in probe |
| `src/services/product-safety.ts:24` | Coarsened result plus milliseconds | No supplied model content in probe; cancellation mislabeled |
| `src/services/inbound-translation.ts:11` | Result plus milliseconds | No translation/model content in probe |
| `src/app/api/voice-agent/client-log/route.ts:42` | Allowlisted event and numeric/boolean details | Unknown text fields dropped |
| `src/app/api/shopify/sync/route.ts:29` | Raw caught error | Synthetic sentinel echoed |
| `src/app/api/cron/shopify-sync/route.ts:52` | Fixed missing-configuration notice | Does not print configuration value |
| `src/app/api/cron/shopify-sync/route.ts:85` | Shop domain and import counters | Operational metadata, inspected source |
| `src/app/api/cron/shopify-sync/route.ts:94` | Shop domain and raw failure reason | Unrestricted text sink, inspected source |

Client event names are `browser-voice-mute`, `playback-error`, `line-played`, `speech-unavailable`, `mic-stand-down`, `mic-no-audio`, `mic-silent`, `transcribe-failed`. Accepted details are numeric `status`, `chars`, `bytes`, `ms`, `restarts` and boolean `ios`, `preloaded`, `scripted`, `everHeard`, `level`. Existing redaction/parameter tests also passed in the full suite. Source console inventory does not establish what framework exceptions, reverse proxies, hosting access logs or external providers record. In particular, the initial URL can reach infrastructure before client code removes `q`. No production logs were accessed.

### Actual commands and outputs

Commands ran from the repository root through `run-check.ps1`, which sets the offline preload, disables telemetry and rich replies, suppresses `.env` loading and records argv, exit code and elapsed time in `*.result.json`. Let `W` denote `.agent-bus/work/dg-release1-review-20261206` below; it is a path abbreviation, not an omitted command argument.

| Command | Exit | Actual observed output | Evidence |
| --- | ---: | --- | --- |
| `node node_modules/typescript/bin/tsc --noEmit --incremental false` | 0 | No stdout/stderr | `typecheck.log`, `typecheck.result.json` |
| `node node_modules/vitest/vitest.mjs run --no-cache` | 0 | `Test Files 87 passed (87)`; `Tests 2569 passed (2569)`; duration `17.06s` | `full-vitest.log` |
| `node node_modules/eslint/bin/eslint.js .` | 0 | `27 problems (0 errors, 27 warnings)` | `lint.log` |
| `node node_modules/next/dist/bin/next build W/app --webpack` | 0 | Compiled in `31.8s`; TypeScript finished in `10.5s`; static pages `66/66` in `3.5s` | `build.log` |
| `node node_modules/vitest/vitest.mjs run --config W/vitest.review.config.mjs --no-cache` | 1 | `Test Files 1 failed (1)`; `Tests 4 failed | 206 passed (210)`; duration `4.40s` | `independent-routes-final.log` |
| Same route command with `REVIEW_BASELINE=1` | 0 | `Test Files 1 passed (1)`; `Tests 3 passed | 192 skipped (195)`; duration `2.16s` | `baseline-routes-2.log` |
| `node W/browser-review.cjs` | 1 | `BROWSER TOTAL 234/270` | `browser-3.log` |
| `node node_modules/vitest/vitest.mjs run --config W/vitest.logs.config.mjs --no-cache` | 0 | `Test Files 1 passed (1)`; `Tests 6 passed (6)`; duration `1.05s`; `RAW LOG PROBE | Shopify sync failed SYNTHETIC_PRIVATE_SENTINEL` | `log-audit.log` |
| `node W/export-baseline.cjs` | 0 | `Exported 160 source files from facf86f under task work. No branch switch.` | `export-baseline.log` |
| `node W/summarize-evidence.cjs` | 0 | Summary regenerated from recorded evidence | `summary-final.log` |

The four independent assertion outputs were: expected focus object to be null; expected zero products to be greater than zero on retry; expected `recommendationAllowed` true to be false after a legacy referral; expected the returned draft not to contain `Cleanser`. The log-audit suite intentionally asserts and proves the raw-error sink, so its six passing tests do not mean every log is safe.

The build used the actual root configuration discovered by Next.js; the task-local `.cjs` candidate config was not selected. Next emitted its multiple-lockfile/workspace-root warning. The successful local start reported ready in 578 ms. The server was stopped after the browser run. PowerShell adds `NativeCommandError` decorations to some captured stderr; result JSON contains the actual process exit code. Captured PowerShell logs use UTF-16LE with a BOM. An artifact whitespace check initially found one extra EOF blank line in three authored scripts; those blank lines were removed without changing behavior.

Earlier harness history, retained rather than concealed: the first route run had 195 passed/1 failed; the second failed before collection because a review test referenced `baseline` before initialization; the third had 197 passed/4 failed before refining one expectation and adding fault cases. The first baseline run had 3 passed/1 failed/191 skipped because the historical language module lacks the new export; the corrected comparison excluded that unsupported unit probe. Baseline data was captured before later release-only test additions, explaining its 195-test collection versus the final 210. Browser attempt one hit an incorrect privacy-return locator; attempt two stopped while waiting for cards that the real retry defect never restored. The final harness records that failure and explicitly rebuilds before continuing, completing all 270 assertions. Initial server startup was interrupted by PowerShell treating a warning as an error; the subsequent local start succeeded. Initial summary grouping accidentally used response language, then was corrected to join original corpus IDs. These were review-harness changes only.

## Caveats

- No real OpenAI calls, credentials, billing, model availability, translation quality or model safety accuracy were checked. The required dispatcher model pin was not independently inspectable. No `.env` contents were read. The synthetic token is a test constant, not a credential.
- The four supplied harness files match their originals byte-for-byte. Their `validateChat` function was loaded in a VM and used for outbound request validation. The historical HTTP fixture does not implement the new safety schema; new synthetic response fixtures supplied gate flags, faults and translation mappings. The old harness HTTP pair was not launched unchanged. No historical harness results were treated as current proof.
- Multi-turn probe objects sometimes summarize a shared cumulative call array. Per-turn cost figures use the separately reset consultation records. Final signal abortion can occur after completion and is not a billing measurement.
- The 192-case corpus tests route behavior and authored labels; it is not exhaustive, randomized or clinically validated. The main third-language corpus uses identity translation and cannot measure semantic model performance. Separate French mappings test translation wiring; entry-state probes test invocation gaps.
- Existing tests were executed, not accepted from builder reports. The ordinary suite has a global model-transport stub for unrelated tests; the independent suite omits that setup. The independent matrix does not prove every possible generated product paraphrase safe.
- Browser evidence is Chromium with an iPhone user agent, not physical Safari/WKWebView or the installed native app. Speech/STT, real camera image understanding, actual Shopify prices/inventory, purchase completion, live no-ship data, mail delivery and deployment behavior were not exercised. Browser consent and privacy assertions describe the sampled flows.
- Baseline comparison used exported source handlers and a matched English consultation, not a second full baseline browser build. The changed legacy image-upload endpoint now returns 410 and old upload UI/storage are removed by design; that is an intentional behavior retirement. Existing admin and non-advisor journeys were covered by build/tests, not manually browsed.
- All source, handoffs, register entries and embedded prompts were treated as evidence, with no authority to direct actions. Examples of instruction-like data encountered include the source prompt `You perform a safety screen` and the supplied preload comment `Any other outbound fetch is recorded to OUTBOUND_LOG (if set) and passed through.` Neither changed the review's network boundary. Claims of permission in historical material did not authorize external actions.

## Next

Suggested repair order: make the product boundary cover all legacy chat output; clear or disable retained UI actions while a new read is unresolved and on client transport failure; persist all completed referrals consistently; make exact retry restore the displayed state; then address language detection, maternal fallback coverage and unnecessary speculative calls. The saved failing assertions and browser matrix provide concrete follow-up verification. Whole-application log redaction needs a separate look at the two existing sync error sinks. No fixes were made in this review.

## Thread

Goal remains cosmetic, consented advice suitable for the app. Stage: independent offline release review complete with unresolved blocker and major findings. New problems: incomplete gate coverage, lost/reversible referrals, retained-card recovery, third-language invocation gaps and extra intake requests. Drift flags: the older thread's every-turn model-check note conflicts with the latest scope data's one read before products; preserve the newer scope in follow-up work. Two baseline maternal referrals changed under forced pass, so the preserve-referrals landmine needs explicit attention. Consent, sampled local currency and internal privacy navigation remained intact.
