# Open Agentic Web Local MVP

A dependency-free, loopback-only demonstration of two interoperable agentic websites for the Open Agentic Web Challenge.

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

`media/agentic-web-demo.mp4` is a 31-second local capture of discovery, consent, cross-site composition, write confirmation, and results.

## Scope and honesty

This is a tested local subset, not a certified conforming or publicly deployed entry. See [CONFORMANCE.md](CONFORMANCE.md) for the exact implemented behavior, official sources, verification evidence, deliberate gaps, and remaining public-deployment/terms steps.

## License

MIT. See [LICENSE](LICENSE).
