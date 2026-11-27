# Harbor × Atlas — Open Agentic Web Demo

## Summary

Harbor × Atlas is a dependency-free demonstration of two interoperable agentic websites. Harbor discovers Atlas through published JSON artifacts, asks for consent before every third-party request, resolves a named peer link, composes the peer graph inside the caller runtime, and completes a grounded Seattle trip-planning task. A write action is shown only after explicit confirmation and is stored locally in the caller browser.

The public deployment uses two distinct HTTPS origins:

- Harbor caller: https://kyliewen.github.io/open-agentic-web-mvp/
- Atlas public artifacts: https://cdn.jsdelivr.net/gh/KylieWen/open-agentic-web-peer@f1dacd5759f6786623f2c640ccadf2ae40334561/
- Atlas direct UI: https://kyliewen.github.io/open-agentic-web-peer/

Source repository: https://github.com/KylieWen/open-agentic-web-mvp  
Peer repository: https://github.com/KylieWen/open-agentic-web-peer  
Verified caller commit: `aed820cba2062a49180538eac2ed1a072c6b71c2`  
Verified peer commit: `f1dacd5759f6786623f2c640ccadf2ae40334561`

## What the project demonstrates

1. **Publication and discovery.** Each site publishes `agent-manifest.json`, a resolved two-agent JSON serialization of HOCON, and `links.json`. Harbor derives the artifact base from the final `/agents/<network>` path and selects only an exact network-name match.
2. **Consent before contact.** The caller asks before each third-party manifest, network-definition, and link-map request. Denial prevents the first network contact. Remembered consent is scoped to the approved origin for the current session.
3. **Named-link composition.** Harbor's `trip_concierge` delegates to `trip_planner`, resolves the published `city_guide` link, loads Atlas's graph, and runs it locally with the caller's router.
4. **Grounded local capability.** Atlas uses a caller-registered `city_catalog` action and its internal `brief_writer`. The catalog is explicitly demonstration-only and never claims verified hours, availability, bookings, or business outcomes.
5. **Private-context filtering.** Private data is denied by default. Harbor allows only `trip_id` to the exact `city_guide` destination and accepts only that field back. The demonstration sentinel is absent from peer-facing fields, prompts, traces, and results.
6. **Confirmed local writes.** `save_trip` displays the action, origin, arguments, and request ID before dispatch. The static adapter uses an idempotency key and browser-local storage; conflicting reuse of a key is rejected.
7. **Static, credential-free operation.** The public demo uses a deterministic scripted router, same-origin catalog reads, and browser-local writes. It sends no API-key-bearing request, makes no paid inference call, and requires no login.

## How it is built

The project uses standard browser APIs and Node.js only for local tooling. The browser runtime parses and validates network artifacts, executes bounded agent turns, performs internal delegation, resolves peer references, and records a visible trace.

The static adapter shares the same deterministic decision logic as the loopback SSE router. `shared/static-actions.js` implements the same-origin catalog fetch and idempotent local trip store. `scripts/build-static.mjs` produces caller and peer bundles with relative assets, restrictive CSP, the approved peer origin, and the published named link.

The implementation is a tested subset of the Open Agentic Web MVP specification. It is not claimed as certified conforming. See `CONFORMANCE.md` for the exact implemented behavior, official sources, deliberate gaps, and remaining historical-specification reconciliation.

## Judge testing instructions

1. Open https://kyliewen.github.io/open-agentic-web-mvp/ in a current Chrome or Edge browser.
2. Click **Discover**. Confirm that no Atlas request occurs before the consent dialog appears.
3. Approve consent. Harbor should report an exact `city_guide` match and load two Atlas agents.
4. Enter a rainy-day Seattle request, enable **Save trip**, and click **Run**.
5. Confirm that the write dialog shows the action, caller origin, arguments, and request ID before any local write occurs.
6. Approve the write. The result should mention MoPOP and the Seattle Public Library Central Branch, label the data demonstration-only, and show a local receipt.
7. Inspect the trace. It should show consent, artifact fetches, peer invocation, tool results, write confirmation, and the receipt without the private sentinel.
8. Open https://kyliewen.github.io/open-agentic-web-peer/ to run Atlas directly.

No credentials, paid API, external model, or browser extension are required.

## Verification

- `npm test`: **60/60 passed**.
- Loopback two-site HTTP smoke: **PASS**.
- Loopback Chrome smoke: **PASS**.
- Static dual-origin Chrome smoke: **PASS**.
- Public HTTPS Chrome smoke: **PASS** across GitHub Pages and jsDelivr.
- Public smoke result: **0 JavaScript exceptions, 0 caller API requests, 0 peer API requests**.
- Machine-readable public evidence: `artifacts/static-browser-smoke.json`.
- Public caller screenshot: `artifacts/caller-static.png`.

## Honest limitations

- The deterministic `local-scripted-1` router is demonstration logic, not a general-purpose LLM.
- The catalog is synthetic sample data, not live or verified venue information.
- Redirects are blocked rather than followed with destination re-consent.
- There is no BYOK, OAuth, MCP authentication, coded-tool transport, `.well-known` discovery, A2A, durable background execution, or production operations layer.
- Structured outputs are returned, but no output schema is declared.
- Historical reconciliation against the specification revision frozen on 11 November 2026 and organizer conformance review remain outstanding.

## License

MIT. See `LICENSE`.
