# Local fee endpoint fixtures

The two browser-facing fee endpoints, `/api/relay-fee` and `/api/cctp-fee`, normally call Axelar and Circle. Live providers make interface debugging awkward: an estimate changes between runs, an outage cannot be reproduced on demand, and a real quote can walk the flow to the edge of signing. `scripts/fee-fixtures.mjs` answers both endpoints from fixtures while you work, so you can inspect mock provider payloads, force an unavailable provider and compare interface states. Nothing is signed and nothing leaves your machine.

The proxy forwards every other request, including the development HMR socket, to the running dev server. The page you debug is the real application with the real client validation. Only the two fee responses and their capability probes are fixtures.

## What the fixtures contain

Provider payloads, copied from the shapes the endpoints parse:

- Axelar ITS sends `POST https://testnet.api.gmp.axelarscan.io` with `method: "estimateITSFee"` and answers `150000` as plain text, in seven-decimal XLM units.
- Circle CCTP sends `GET https://iris-api-sandbox.circle.com/v2/burn/USDC/fees` and answers `[{ "finalityThreshold": 2000, "minimumFee": 0, "forwardFee": { "low": "100000", "med": "120000", "high": "150000" } }]`.

The endpoint fixtures apply the same rules as the application: ten percent headroom rounded up for the approved budget, and the Circle median multiplied by ten to reach seven-decimal Stellar units. Each response carries a fresh `observedAt` and a 30 second `validUntil`, because the client rejects a stale or clock-skewed observation. The app's own parsers and validators check the fixture bodies in `scripts/fee-fixtures.test.mjs`, so a contract change fails the test suite instead of drifting quietly.

A relay response looks like this:

```json
{
  "amount": "165000",
  "estimatedAmount": "150000",
  "token": "XLM",
  "decimals": 7,
  "destination": "ethereum-sepolia",
  "provider": "Axelar ITS",
  "observedAt": "2026-12-20T00:00:00.000Z",
  "validUntil": "2026-12-20T00:00:30.000Z",
  "lane": { "source": "stellar-testnet", "destination": "ethereum-sepolia", "route": 1 }
}
```

A CCTP response carries the requested destination, `"finality": 2000`, `"provider": "Circle CCTP"` and `lane.route` 0.

## Start the workflow

Terminal one, the real dev server:

```bash
npm run dev
```

Wait until it reports `http://localhost:3000`.

Terminal two, the fixture proxy:

```bash
npm run fee:fixtures
```

It prints the proxy origin, the forwarding target and the current modes. Open `http://127.0.0.1:3100`, not port 3000. The proxy retargets the development origin headers so the dev server accepts the page.

- `--port`: proxy port. Default `3100`.
- `--target`: dev server or preview origin to forward to. Default `http://127.0.0.1:3000`.
- `--relay`: relay fixture mode at startup. Default `available`.
- `--cctp`: CCTP fixture mode at startup. Default `available`.
- `--delay`: delay used by the slow mode, in milliseconds. Default `2000`.
  | `--print` | off | Print the fixtures and exit |

`node scripts/fee-fixtures.mjs --print` shows both provider payloads and both endpoint contracts without starting a server.

## Inspect the mock responses

```bash
curl -s http://127.0.0.1:3100/__fee-fixtures/providers | python3 -m json.tool
curl -s http://127.0.0.1:3100/api/relay-fee | python3 -m json.tool
curl -s "http://127.0.0.1:3100/api/cctp-fee?destination=base-sepolia" | python3 -m json.tool
curl -sI http://127.0.0.1:3100/api/cctp-fee
```

The `HEAD` request answers 204 with `X-Hyperion-Runtime` and `X-Hyperion-Fee-Route`, the same capability contract the page probes on load. The CCTP lane requires one of `sepolia`, `base-sepolia` or `arc-testnet`; anything else answers 400 with the same bounded error the endpoint uses.

## Simulate an unavailable provider

```bash
curl -s -X POST http://127.0.0.1:3100/__fee-fixtures/mode \
  -H 'content-type: application/json' \
  -d '{"relay":"unavailable"}'
curl -sI http://127.0.0.1:3100/api/relay-fee
```

The fee read now answers 503 with `Retry-After: 5` and the endpoint's diagnostics body. Switch back the same way:

```bash
curl -s -X POST http://127.0.0.1:3100/__fee-fixtures/mode \
  -H 'content-type: application/json' \
  -d '{"relay":"available"}'
```

- `available`: `HEAD` answers 204 and `GET` answers 200 with a valid contract.
- `unavailable`: `HEAD` answers 204 and `GET` answers 503 with `Retry-After: 5`.
- `malformed`: `HEAD` answers 204 and `GET` answers 200 with an invalid contract.
- `slow`: `HEAD` answers 204 and `GET` answers 200 after the configured delay.
- `missing`: both `HEAD` and `GET` answer 404.

## Compare interface states

Open the proxy origin, choose a destination that offers the rail and enter an amount. The route check runs on its own, so the fee states below do not need a wallet.

- `available`: the route check passes and the fee details fill in after the quote. Review continues to simulation.
- `unavailable`: the alert reads `Live bridge pricing is rate-limited. Try again in 5 seconds.` and the retry button counts down to `Retry fee quote`.
- `malformed`: the alert reads `Provider fee response failed schema validation.` and review stays blocked.
- `missing`: the help text under the review action reads `Live fees are unavailable for this route.`
- `slow`: the route check stays in its checking state until the delay ends, then the fee appears.

The client keeps a per-provider cooldown and a quote cache, so reload the page after changing a mode. A reload also repeats the capability probe.

## Prove nothing was sent

```bash
curl -s http://127.0.0.1:3100/__fee-fixtures/requests | python3 -m json.tool
```

Each entry records the method, path, route, mode and status. Fee entries are `HEAD` and `GET` only. Writes forwarded to the application are recorded separately with `route: "app"`, so the log shows exactly what the page asked for. The fixture never contacts Axelar or Circle, and this workflow never opens a wallet prompt, so no signature, approval or broadcast can occur.

## Troubleshooting

- Port 3100 is busy: `npm run fee:fixtures -- --port 3101`.
- A blank page or a proxy error: start the dev server first, or point `--target` at the origin it actually uses.
- Hot reload stops updating: reload the page. The proxy forwards the socket, but a restarted dev server needs a fresh page load.
- The page says live fees are unavailable while the mode is `available`: reload so the capability probe reaches the proxy, then check `curl -sI http://127.0.0.1:3100/api/relay-fee`.
- CCTP answers 400: pass one of the supported destination keys.
- A retry button keeps counting down after switching back to `available`: wait for the cooldown or reload the page.

## Related reading

- `docs/fee-quote-status-retry-reference.md` maps each fee status to the client action and retry behavior.
- `docs/unsigned-testnet-bridge-walkthrough.md` covers the review flow without an approval.
- `docs/review/provider-cooldown-budget/README.md` covers the provider budget and cooldown behavior these fixtures model.
