# Open Agentic Web Demo

A dependency-free demonstration of two interoperable agentic websites for the Open Agentic Web Challenge, with loopback and public static dual-origin adapters.

## Public demo

- Harbor caller: https://kyliewen.github.io/open-agentic-web-mvp/
- Atlas public artifacts: https://cdn.jsdelivr.net/gh/KylieWen/open-agentic-web-peer@f1dacd5759f6786623f2c640ccadf2ae40334561/
- Atlas direct UI: https://kyliewen.github.io/open-agentic-web-peer/

Harbor and the Atlas artifact origin are distinct HTTPS origins. The public Chrome acceptance test passed discovery, consent, named-link resolution, cross-site composition, write confirmation, local storage receipts, private-context filtering, and direct peer UI with zero JavaScript exceptions and zero API requests.

## Run

Requires Node.js 22+ and Chrome/Edge for the browser check.

```sh
npm start
# Harbor caller: http://127.0.0.1:4317
# Atlas peer:   http://127.0.0.1:4318

npm run check
```

`npm run check` runs 60 automated tests, a fixed-port two-site HTTP smoke test, and a real headless-browser UI test. `npm run test:static-browser` separately verifies the static dual-origin bundles in Chrome, including consent, named-link resolution, local storage writes, and private-context filtering. Neither command deploys or contacts challenge services.

## Demo video

`media/agentic-web-demo.mp4` is a 31-second local capture of discovery, consent, cross-site composition, write confirmation, and results. For the challenge submission, use the entrant narration script in `media/open-agentic-web-video-script.md` and the ready-to-paste project text in `SUBMISSION.md`.

## Scope and honesty

This is a tested public static subset, not a certified conforming entry. See [CONFORMANCE.md](CONFORMANCE.md) for the exact implemented behavior, official sources, verification evidence, deliberate gaps, and remaining submission/terms steps.

## License

MIT. See [LICENSE](LICENSE).
