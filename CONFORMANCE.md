# Conformance and gap report

Status: **public static dual-origin demo deployed and browser-verified; not registered, submitted, or certified conforming.**

## Sources read

- Official MVP specification, profile 0.3 dated 18 November 2026: https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md
- Neuro SAN HOCON reference: https://github.com/cognizant-ai-lab/neuro-san/blob/main/docs/agent_hocon_reference.md
- Official challenge rules: https://cognizant-agenticweb.devpost.com/rules
- Read on 27 November 2026. The rules require conformance to the specification **as of the Submission Period start (11 November 2026)**. The linked current specification is dated 18 November; the historical 11 November revision was not independently verified. This remains a submission-stage gap.

## Run locally

Requires Node.js 22+ and, for the browser check, an installed Chrome or Edge. There are no npm dependencies.

```sh
npm start
# Harbor caller: http://127.0.0.1:4317
# Atlas peer:   http://127.0.0.1:4318

npm run check
```

`npm run check` runs all automated tests, the fixed-port two-site HTTP smoke test, and a real headless-browser UI test. `npm run test:static-browser` builds temporary static caller/peer bundles and verifies them across two local origins in Chrome. Neither command deploys or contacts challenge services.

## Implemented and tested subset

| Area | Implemented behavior | Evidence |
| --- | --- | --- |
| Publication | Each site publishes `agent-manifest.json`, a resolved two-agent JSON serialization of HOCON, and `links.json`; public artifacts have CORS and no credential support. | `test/protocol.test.mjs` |
| Data validation | Stable metadata, unique named agents, descriptions, instructions, object input schemas, valid front agent, local references, and finite limits. Malformed networks, duplicates, missing references, unresolved substitutions, executable fields, and unsupported capability objects fail before inference. | `test/validation.test.mjs` |
| Browser runtime | JavaScript parsing/validation, agent loop, internal delegation, OpenAI-compatible SSE parsing, structured result propagation, tool errors, bounded history, sequential execution, and finite depth/invocation/remote-call/time/step budgets. | `test/execution.test.mjs` |
| Discovery | A peer URL's final component is the exact network name; the preceding path is the manifest base. Manifest `hocon` values resolve relatively or absolutely. Missing or duplicate exact matches fail. | `test/discovery.test.mjs` |
| Consent and policy | Third-party manifest, definition, and link requests each require approval by default. Explicit session remembering is origin-scoped. Origin allowlists and every additional peer hop are checked before contact. Artifact fetches omit credentials. | `test/discovery.test.mjs`, `scripts/browser-smoke.mjs` |
| Composition | Harbor's `trip_concierge` delegates internally to `trip_planner`, resolves the published `city_guide` link, loads Atlas's graph, and runs it locally. Atlas uses a caller-registered catalog action and its internal `brief_writer`. | `test/integration.test.mjs`, `scripts/smoke.mjs` |
| Inference isolation | The caller instantiates one router. Peer manifest router metadata is never adopted. No API-key/BYOK path exists, and no caller credential is attached to peer requests. | `test/discovery.test.mjs`, `test/integration.test.mjs` |
| Private context | Deny-by-default across networks. Harbor allows only `trip_id` to the exact `city_guide` destination and accepts only that field back. `secret_token` is absent from peer-facing fields, prompts, traces, and results. | `test/execution.test.mjs`, `test/integration.test.mjs` |
| Grounded capability | `city_catalog` is a registered same-origin read action with schema validation. Its static data is explicitly labeled demonstration-only and not a verified business outcome. | `test/execution.test.mjs`, `test/protocol.test.mjs` |
| Writes and outcomes | `save_trip` is a registered write action. The runtime shows action, origin, arguments, and request ID; binds reviewed arguments; uses an idempotency key; and never retries an unknown write outcome. | `test/execution.test.mjs`, `test/integration.test.mjs` |
| Safety and observability | Peer instructions are marked untrusted in model input; no peer code is executed; failures use visible stable codes; traces expose agents, tools, origins, consent, receipts, and budgets without secrets. Restrictive CSP and security headers are served. | `shared/runtime.js`, `shared/server.mjs`, browser test |
| UI | Harbor provides discovery, consent, a cross-site task, write confirmation, results, privacy status, and a trace. Atlas provides a direct network UI. Both were exercised in Chrome. | `scripts/browser-smoke.mjs`, `artifacts/caller-local.png` |
| Static deployment | The client-static adapter uses the same deterministic decision logic, a same-origin catalog fetch, and idempotent browser-local trip writes. Temporary dual-origin bundles were exercised in Chrome without any server API request. | `test/static-deployment.test.mjs`, `scripts/static-browser-smoke.mjs`, `artifacts/static-browser-smoke.json` |

### Private-policy field note

The required destination-scoped behavior is implemented using `allow.to_downstream.networks` and `allow.from_downstream.networks` in the published JSON. Those keys are a local profile extension used by this runtime; they are **not claimed as normative Neuro SAN schema fields**. The upstream rule uses the HOCON reference's `allow.to_upstream.sly_data` form.

## Exact verification result

`npm run check` exited 0 on 27 November 2026:

- Node automated tests: **60 tests, 60 passed, 0 failed, 0 skipped**, duration **1258.0622 ms**.
- Two-site smoke: **PASS**; 4 agent invocations, 4 remote calls, 3 consent decisions, 1 write confirmation, 3 peer artifact GETs, **0 peer API requests**, returned private fields `["trip_id"]`.
- Browser smoke: **PASS** in `chrome.exe`; caller UI, consent-before-contact, discovery, cross-site task, write confirmation, privacy, and direct peer UI all passed; **0 JavaScript exceptions**. During composition the peer received 3 artifact requests and 0 API requests. The later direct Atlas run made 5 same-origin API requests, as expected.
- Static browser smoke: **PASS** in `chrome.exe`; consent-before-contact, discovery, named-link resolution, cross-site composition, write confirmation, local storage receipt, private-context filtering, and direct peer UI all passed; **0 JavaScript exceptions**, **0 caller API requests**, **0 peer API requests**. Screenshot: `artifacts/caller-static.png`; machine-readable summary: `artifacts/static-browser-smoke.json`.
- Loopback screenshots: `artifacts/caller-local.png`; machine-readable browser summary: `artifacts/browser-smoke.json`.
- Public HTTPS browser smoke: **PASS** in `chrome.exe`; Harbor at `https://kyliewen.github.io/open-agentic-web-mvp/` discovered Atlas artifacts at `https://cdn.jsdelivr.net/gh/KylieWen/open-agentic-web-peer@f1dacd5759f6786623f2c640ccadf2ae40334561/`. Consent, named-link resolution, composition, write confirmation, local receipt, privacy filtering, and direct Atlas UI at `https://kyliewen.github.io/open-agentic-web-peer/` all passed; **0 JavaScript exceptions**, **0 caller API requests**, **0 peer API requests**. The same `artifacts/caller-static.png` and `artifacts/static-browser-smoke.json` now contain this public-run evidence.

## Deliberate gaps / non-claims

1. **No general LLM.** The default `local-scripted-1` router is deterministic local demonstration logic speaking an OpenAI-compatible SSE shape. It is not evidence of natural-language model quality or paid/provider inference.
2. **No BYOK, OAuth, MCP, or interactive MCP authentication.** MCP capability objects fail closed. Cross-site action transport is not implemented; actions remain same-origin.
3. **No full HOCON parser or official schema validator.** Only fully resolved JSON in the implemented HOCON subset is accepted. JSON Schema support is intentionally limited; unsupported constructs fail closed.
4. **Redirects are blocked**, not followed with redirect-destination re-consent. Static deployments should avoid redirects; this is narrower than the specification's normal-fetch redirect behavior.
5. **No coded tools, `.well-known` discovery, A2A, model-capability negotiation, multi-network same-site resolution, durable/background execution, or production operations.** These are not claimed.
6. **Structured outputs are returned but no output schema is declared.** The catalog is synthetic local sample data, not live or verified venue information.
7. **No certification claim.** The public static deployment is live and tested, but historical-spec reconciliation, organizer conformance review, and final eligibility remain undone.

## Remaining video / terms / submission steps

Public deployment and public browser verification are complete. The following submission-stage steps remain.

1. Confirm entrant eligibility, conflicts, original ownership, English materials, and that the project received no disallowed Sponsor/Administrator support. Reconcile the implementation against the specification revision frozen on 11 November 2026.
2. Record an English demonstration video **under two minutes** showing the public browser flow and the entrant explaining the project. Do not include third-party trademarks, copyrighted music, or other material without permission. Upload it as publicly visible on YouTube and provide its link; no upload was made here.
3. Register on Devpost, review and accept the Official Rules as part of submission, complete all required fields (public site URL, text description, video link, screenshots, and testing instructions), and submit by **11 January 2027, 8:00 am Pacific**. Registration, terms acceptance, and submission remain outstanding.
4. Keep judging access free and unrestricted through the Judging Period ending **18 January 2027, 5:00 pm Pacific**.

Only the challenge organizers can determine Stage One conformance and eligibility.
