# Independent Derma Guru review

Target: `main..codex/dg-safety-ar-20261121`, ending at `3d16efa`.

These are new review tests only. No implementation or existing test file was changed.
The standard Vitest configuration excludes this directory, so its passing result
does not include the adversarial cases here.

Run the route review from the repository root:

```text
npx vitest run --config review/dg-review-20261121/vitest.config.mts
```

The suite calls the real route handler with the mock provider, disabled database
configuration and blocked fetch. It covers 60 shopping phrasings, 40 additional
medical phrasings at opening and after a routine, 40 phase-ordering combinations,
retained referral context, normaliser syntax and both speech GET whitelists.
It reads the baseline triage module from Git without checking out or changing main.
Results are saved under `.agent-bus/work/dg-review-20261121/`, using a new version
when evidence already exists. Review failures are retained as evidence.

For the exact sanitised local environment used for this review, the accompanying
bus evidence includes `run-offline.cjs` and `offline-guard.cjs`. The runner starts
with an environment allowlist, disables Next env-file loading and external service
fetches, and logs the actual exit status. Its modes are `review`, `types`, `suite`,
`dev`, `matrix` and `browser`. The browser scripts block external browser requests
and paid speech and simulate or deny device access.

The independent browser proof requires the offline local server on
`http://127.0.0.1:3107` and system Chrome:

```text
node review/dg-review-20261121/browser-review.mjs
```

It checks the consent gate before and after language changes, repeated opening
questions, conversation loss, retained routine purchase links after referral,
and the next turn after a medical warning. It never visits a live store.

Observed results and limitations are recorded in the outbox handoff. The route
suite intentionally has failing assertions on the reviewed implementation.
