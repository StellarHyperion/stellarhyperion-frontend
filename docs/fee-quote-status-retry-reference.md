# Fee Quote Status and Retry Reference for Contributors

This reference maps each fee quote status returned by the `/api/relay-fee` (Axelar ITS) and `/api/cctp-fee` (Circle CCTP) endpoints to the expected client action. Use it when implementing or reviewing fee quote handling, retry logic, and contributor-facing error messaging. All examples use synthetic fixtures; no live provider data is required.

Both fee routes share a fixed server process budget: 120 admitted requests per minute and at most four concurrent provider calls. A saturated route returns `429` with `code: RATE_LIMITED`, an integer `retryAfter`, and a `Retry-After` header. Upstream `429`/`503` sets one bounded cooldown per provider, shared across destinations. Every provider call has a 15-second timeout and an 8192-byte response limit.

---

## 1. Status to Client Action Map

| Status | HTTP | Endpoint | Cause | Expected Client Action |
|--------|------|----------|-------|----------------------|
| `available` | `200` | relay / cctp | Provider returned a valid, positive fee estimate. | Proceed to review; show amount, estimatedAmount, token, decimals. Enable signing when budget and simulation pass. |
| `incomplete` | `503` | relay / cctp | Provider returned malformed, null, timestamped, or non-numeric data. | Show "pricing unavailable". Do not substitute a fixed or zero price. Offer manual retry after a short delay. |
| `zero` | `503` | relay / cctp | Provider returned a zero amount. | Treat as unavailable. Do not create a zero-fee transfer. Offer retry. |
| `unavailable` | `503` | relay / cctp | Provider down, non-OK response, timeout, or oversized payload. | Show "pricing unavailable". Respect any `Retry-After` before retrying. |
| `MALFORMED_QUERY_PARAMETER` | `400` | relay / cctp | Invalid request shape (oversized URL, empty or repeated parameter). | Reject before reaching provider. Show bounded error; never echo caller text. |
| `UNSUPPORTED_QUERY_PARAMETER` | `400` | relay / cctp | Query parameter not on the endpoint allowlist. | Reject before reaching provider. Show bounded error listing supported fields. |
| `RATE_LIMITED` | `429` | relay / cctp | Process budget exhausted (120/min, 4 in-flight) or upstream cooldown. | Show "busy, retry after N seconds". Honor `Retry-After`. Do not automatically retry. |

---

## 2. Detailed Status Handling

### 2.1 Invalid Input (`400`)

Both endpoints validate the request before any provider call. Invalid input never reaches Axelar or Circle.

**relay-fee** (`/api/relay-fee`): accepts no query parameters. Any parameter returns `400`.

**cctp-fee** (`/api/cctp-fee`): accepts only `destination`. The value must be one of the configured testnet allowlist entries (sepolia, base-sepolia, arc-testnet). Unknown, repeated, empty, or over-length values return `400`.

Client action: display a bounded error message. Do not retry with the same invalid input. Prompt the user to correct the request.

### 2.2 Provider Downtime (`503`, `unavailable`)

The provider returns a non-OK status, the fetch times out after 15 seconds, or the response body exceeds 8192 bytes. The route catches the error and returns `503` with `diagnostics.provider` set to `axelar` or `circle` and `diagnostics.estimateStatus` set to `unavailable`.

Client action: show "Relay gas pricing is unavailable" or "Circle forwarding pricing is unavailable. Try again later." Do not cache the unavailable result. Offer a manual retry button. Do not fall back to a fixed or simulated price.

### 2.3 Cooldown (`429`, `RATE_LIMITED`)

Two sources of cooldown:

1. **Process budget**: more than 120 fee requests in a rolling 60-second window, or more than 4 concurrent provider calls.
2. **Upstream cooldown**: the provider returned `429` with a `Retry-After` header, setting a bounded per-provider cooldown shared across destinations.

The route returns `429` with `code: RATE_LIMITED`, an integer `retryAfter`, and `Retry-After: <seconds>`.

Client action: disable fee retry, show the retry-after delay, and preserve the user's composer inputs. Retry only after the cooldown expires. Expiry never automatically signs, sends, or retries a quote.

### 2.4 Stale Quote

A fee observation is valid for 30 seconds (`FEE_OBSERVATION_MAX_AGE_MS`) with a five-second client clock skew allowance (`MAX_FEE_CLOCK_SKEW_MS`). The client-side deadline is `clientValidUntil`, which reserves the full skew window.

Client action: treat a quote older than `clientValidUntil` as stale. Require a fresh quote and simulation before signing. Never sign with an expired observation. A deployment change invalidates all open quotes and pauses signing until reload.

---

## 3. Fixtures for Both Fee Endpoints

All fixtures below are synthetic and exercise the schema without live provider data.

### 3.1 Relay Fee (Axelar ITS) — Success

```json
{
  "amount": "1100002",
  "estimatedAmount": "1000001",
  "token": "XLM",
  "decimals": 7
}
```

Schema: `test/fixtures/relay-fee-response.schema.json` — success branch requires `amount`, `estimatedAmount`, `token` (`XLM`), `decimals` (`7`); error branch requires `error` and `diagnostics.provider` (`axelar`) with `estimateStatus` in `incomplete`, `zero`, `unavailable`.

### 3.2 Relay Fee — Provider Unavailable

```json
{
  "error": "Relay gas pricing is unavailable. No transfer can be prepared.",
  "diagnostics": { "provider": "axelar", "estimateStatus": "unavailable" }
}
```

### 3.3 CCTP Fee (Circle CCTP) — Success

```json
{
  "amount": "140",
  "estimatedAmount": "120",
  "token": "USDC",
  "decimals": 7,
  "finality": 2000
}
```

Schema: `test/fixtures/cctp-fee-response.schema.json` — success branch requires `amount`, `estimatedAmount`, `token` (`USDC`), `decimals` (`7`), `finality` (`2000`); error branch requires `error` and `diagnostics.provider` (`circle`) with `estimateStatus` in `incomplete`, `zero`, `unavailable`.

### 3.4 CCTP Fee — Provider Unavailable

```json
{
  "error": "Circle forwarding pricing is unavailable. Try again later.",
  "diagnostics": { "provider": "circle", "estimateStatus": "unavailable" }
}
```

### 3.5 Rate-Limited Response

```json
{
  "error": "Fee estimates are busy. Retry after the indicated delay.",
  "code": "RATE_LIMITED",
  "retryAfter": 15
}
```

With header `Retry-After: 15`.

---

## 4. Provider Call Count and Cancellation

Cancelled work must not leak the in-flight budget. When a client navigates away, the request's `AbortSignal` is passed to the provider `fetch`. The route's `feeRequestGuard` admission is released in a `finally` block, so an aborted provider call frees its in-flight slot immediately. A subsequent request can then acquire a fresh slot and receive a clean result.

See `test/relay-fee-route.test.ts` for the navigation-cancellation regression test: an aborted mocked fetch returns `503`, and the next request returns `200` with exactly two provider calls recorded.

---

## 5. Retry Decision Tree

```
Fee quote requested
        |
        v
Request valid? -------------------> No --> 400: correct input, do not retry
        |
        v
Yes
        |
        v
Budget available? ------------> No --> 429: wait retryAfter, then retry manually
        |
        v
Yes
        |
        v
Provider responds OK? --------> No --> 503: show unavailable, offer manual retry
        |
        v
Yes
        |
        v
Estimate available & positive? --> No --> 503: show unavailable, do not zero-price
        |
        v
Yes
        |
        v
Quote fresh (within clientValidUntil)? --> No --> require fresh quote + simulation
        |
        v
Yes
        |
        v
Proceed to review and signing
```

---

## 6. What Not to Do

- Do not equate provider execution status with destination delivery; a fee quote only prices the relay leg.
- Do not cache `503` unavailable results as a substitute for a fresh quote.
- Do not retry automatically after cooldown expiry; require explicit user action.
- Do not echo raw caller-supplied query text in `400` error field paths.
- Do not treat a zero provider amount as a free transfer; treat it as unavailable.
- Do not rely on live provider data in fixtures; all statuses are reproducible with the synthetic responses above.
