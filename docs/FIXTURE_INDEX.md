# Frontend fixture index

Exact commands and data files for common UI contribution scenarios. Offline means the
scenario runs without a network connection; online means it calls a live Stellar or EVM
endpoint.

## Wallet scenarios

### Connect and disconnect (offline)

The browser smoke script mocks Freighter, Albedo, xBull and LOBSTR entirely in-page. No
real wallet extension is needed.

```bash
HYPERION_BROWSER_MOCKED=1 HYPERION_BROWSER_URL=http://127.0.0.1:3100 node scripts/browser-smoke.mjs
```

Requires the dev server on port 3000 and the fixture proxy on port 3100:

```bash
npm run dev                                      # terminal 1
node scripts/fee-fixtures.mjs --port 3100        # terminal 2
```

**Offline:** yes. The script blocks all requests that leave the local origin.

### Wrong network warning (offline)

The same smoke script opens a second page with Freighter reporting the public network
passphrase. No live RPC call is made; the passphrase mismatch is detected client-side.

**Data:** injected via `page.addInitScript` in `scripts/browser-smoke.mjs` (search for
`__freighterNetwork`).

---

## Quote and fee scenarios

### Fee fixture proxy modes (offline)

```bash
# Start the proxy in a chosen mode
node scripts/fee-fixtures.mjs --relay unavailable --cctp available
# Or inspect the fixture payloads without starting anything
node scripts/fee-fixtures.mjs --print
```

Available modes: `available`, `unavailable`, `malformed`, `slow`, `missing`.

Provider payloads and the exact JSON the client validates are defined in
`scripts/fee-fixtures.mjs` (`providerFixtures`, `relayFeeFixture`, `cctpFeeFixture`).

**Offline:** yes for all fixture modes.

### Fee route unit tests (offline)

```bash
npx vitest run test/fee-routes.test.ts
npx vitest run test/relay-fee-route.test.ts
npx vitest run test/fee-schema.test.ts
npx vitest run test/fee-caching-policy.test.ts
```

Fixture data: `test/fixtures/axelar-fee-out-of-range-timestamp.json`,
`test/fixtures/relay-fee-response.schema.json`, `test/fixtures/cctp-fee-response.schema.json`.

**Offline:** yes. All provider calls are stubbed with `vi.stubGlobal("fetch", ...)`.

---

## Activity scenarios

### Live activity stream (online, mock EventSource)

```bash
HYPERION_BROWSER_URL=http://127.0.0.1:3100 node scripts/browser-activity-smoke.mjs
```

The script replaces `EventSource` with a fixture that fires `rail_transition` and
`transfer_update` events immediately on open, then simulates three consecutive errors to
trigger the polling fallback. Backend API calls for `/v1/transfers/...` are intercepted by
Playwright's route handler with a fixed transfer fixture defined at the top of
`scripts/browser-activity-smoke.mjs`.

**Offline:** yes for the stream and status rendering; the script blocks all Soroban RPC
calls.

---

## Recovery scenarios

### Synthetic recovery fixtures (offline)

Four synthetic checkpoints are defined in `src/lib/recovery-fixtures.ts`:

| ID | Category | Stage | Observed status |
| --- | --- | --- | --- |
| `pending-bridge` | pending | bridge | pending |
| `unknown-source` | unknown | bridge | null |
| `finalized-confirmed` | finalized | bridge | confirmed |
| `finalized-failed` | finalized | conversion | failed |

To exercise them in the UI, seed `localStorage` from the browser console:

```js
localStorage.setItem(
  "hyperion.testnet.pending-transfer",
  JSON.stringify({
    router: "<router from testnet-deployment.json>",
    account: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    recipient: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
    destination: "sepolia",
    route: 1,
    bridgeAmount: "10000000",
    stage: "bridge",
    txHash: "1".repeat(64),
  }),
);
window.dispatchEvent(new Event("hyperion:pending-transfer"));
```

**Offline:** yes. Recovery inspection reads only from `localStorage` and the RPC; the
browser smoke script further stubs the RPC `getTransaction` response.

### Recovery unit tests (offline)

```bash
npx vitest run test/checkpoint-recovery.test.ts
npx vitest run test/recovery-diagnostics.test.ts
npx vitest run test/claim-recovery.test.ts
```

**Offline:** yes.

### Browser recovery smoke (offline)

The main smoke script (`scripts/browser-smoke.mjs`) exercises archived-router, unknown-router,
`SUCCESS`, `FAILED`, and `NOT_FOUND` transaction states via `seedCheckpoint`. Run it with:

```bash
HYPERION_BROWSER_MOCKED=1 HYPERION_BROWSER_URL=http://127.0.0.1:3100 node scripts/browser-smoke.mjs
```

**Offline:** yes for all recovery states. The Soroban RPC `getTransaction` response is
stubbed via Playwright's route handler.

---

## Identifying fully offline scenarios

A scenario is fully offline when it meets all of the following:

- No real network request leaves the local origin (Playwright blocks outbound, or `vi.stubGlobal` stubs fetch, or no network call is made at all).
- No live Stellar RPC, Horizon, or EVM RPC endpoint is contacted.
- No live fee provider (Axelar, Circle) is contacted.

Fully offline scenarios in this index:

- All wallet scenarios above
- All fee fixture proxy modes
- All fee route unit tests
- Activity stream smoke (Playwright route intercepts all backend calls)
- All recovery scenarios above
