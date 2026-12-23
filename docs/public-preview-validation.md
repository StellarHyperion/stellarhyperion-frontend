# Validating a public frontend preview without signing

Use this checklist to validate a public Hyperion frontend preview using read-only checks. Do not connect a funded wallet for signing, approve any transaction, or broadcast to Soroban RPC or Horizon during preview validation.

## 1. URL and transport checks

Before interacting with the page, confirm the preview origin, public routes, security headers, and fee-route capability markers:

1. **HTTPS origin and hostname**: Verify the preview URL uses `https://` and matches the expected preview or production hostname. Reject unexpected redirects to another origin.
2. **Public page routes**: Confirm `GET /`, `GET /transfers`, and `GET /recover` return HTTP `200` with HTML containing `<html lang="en" data-theme="dark" ...>`.
3. **Content Security Policy**: Confirm responses include a nonce-based `Content-Security-Policy` header and do not allow arbitrary third-party script or connect origins. Check browser DevTools for zero CSP violations and zero uncaught `pageerror` exceptions.
4. **Fee-route capability probes (no provider calls)**: Run `HEAD` requests against `/api/relay-fee` and `/api/cctp-fee`:

   ```bash
   curl -I "$PREVIEW_URL/api/relay-fee"
   curl -I "$PREVIEW_URL/api/cctp-fee"
   ```

   On a Next.js server deployment, each endpoint must return HTTP `204` with:
   - `X-Hyperion-Runtime: next-server-v1`
   - `X-Hyperion-Fee-Route: relay` (for `/api/relay-fee`) or `X-Hyperion-Fee-Route: cctp` (for `/api/cctp-fee`)
   - `Cache-Control: no-store`

   `HEAD` capability probes prove endpoint presence only; they never request external provider fees or authorize signing. On a static-only host, these endpoints are absent and priced signing must remain unavailable while read-only history, public metadata, and saved source-status recovery remain usable.

## 2. Deployment-identity checks

Verify that the running preview serves the expected contract deployment record rather than stale or mismatched configuration:

1. **HTML head metadata**: Inspect the rendered HTML on `/` and confirm `<meta name="hyperion-deployment-commit" content="...">` matches `networks["stellar-testnet"].commit` in `src/config/testnet-deployment.json`.
2. **Live deployment endpoint**: Fetch `/api/deployment` without caching:

   ```bash
   curl -i -H "Cache-Control: no-store" "$PREVIEW_URL/api/deployment"
   ```

   Confirm:
   - HTTP `200` with `Cache-Control: no-store` and JSON body `{ "identity": { ... }, "feeProviders": { "readOnly": true, "methods": { ... } } }`.
   - `identity.chain` is `"stellar-testnet"`.
   - `identity.router`, `identity.token`, `identity.wasmHash`, `identity.commit`, and `identity.deployedLedger` match `src/config/testnet-deployment.json` for the commit under review.
   - `feeProviders` reports only which optional quote methods (`relay`, `cctp`) are configured (`configured` / `unconfigured`), without exposing endpoints or credentials or asserting live quote or lane usability.

3. **Revision-mismatch safety**: Confirm the client checks `/api/deployment` at startup and on focus/visibility changes. When a deployment identity mismatch occurs, unsigned quotes and open reviews must be invalidated and the `Deployment revision` reload notice must appear without requesting wallet access or signing.

## 3. Read-only UI checks

Run these interactive checks in a browser without approving any wallet signature:

1. **Navigation and headings**: Verify `Bridge` (`/` -> `Bridge assets`), `Activity` (`/transfers` -> `Transfer history`), and `Recover` (`/recover` -> `Recover a Stellar claim`) render visible labels, accurate `aria-current="page"` state, and the footer notice `Testnet assets have no cash value.`.
2. **Composer and pickers**:
   - Open `Choose source token` and confirm `USDC` and `XLM` are selectable and the dialog closes cleanly with `Escape`.
   - Open `Choose destination network and token` and confirm `Ethereum Sepolia`, `Base Sepolia`, and `Arc Testnet` appear with `USDC (ITS)` enabled only on `Ethereum Sepolia` and native `USDC` (Circle CCTP) available on supported lanes.
   - Enter invalid amounts and recipient addresses to verify inline validation messages appear and `Review transfer` remains disabled.
3. **Shared-link safety**: Open a bounded query link such as `/?a=1&r=0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa&d=sepolia&t=0&s=native` and confirm the form populates without restoring a pending checkpoint, opening a wallet prompt, or initiating submission.
4. **Wallet picker and read-only inspection**:
   - Open `Connect Stellar wallet` and confirm `Freighter`, `Albedo`, `xBull`, and `LOBSTR` are listed.
   - Use **Stellar public address for read-only inspection** (`Inspect`) with a public testnet address, verify `Read-only inspection` appears in the wallet portfolio drawer, and exit via `Exit inspection`. Do not connect a signing session.
5. **Responsive layout and automated read-only checks**: Confirm zero horizontal overflow at desktop (`1280px`) and mobile (`390px`) widths. You can also run the read-only Playwright smoke suites against the preview URL:

   ```bash
   HYPERION_BROWSER_URL="$PREVIEW_URL" npm run test:browser
   HYPERION_BROWSER_URL="$PREVIEW_URL" npm run test:browser:bridge
   ```

   Verify zero `POST` requests are sent to `soroban-testnet.stellar.org` or `horizon-testnet.stellar.org/transactions`.

## 4. When a preview must not be presented as proving a live transfer

A passing preview check validates interface behavior, routing, headers, and deployment identity. Do **not** present a preview validation as proving a live transfer when any of the following conditions apply:

- **No signed and confirmed source transaction**: No real Stellar Testnet transaction was signed, broadcast, and confirmed on Soroban RPC or Horizon matching the active router, canonical USDC token, sender account, and exact integer amounts.
- **No independently verified destination delivery**: Source confirmation alone does not prove destination delivery. Proving a live transfer requires matching confirmed destination bridge and exact token `Transfer` payment events to the recipient (not merely a balance change or provider reference).
- **Mocked, stubbed, or fixture-backed data**: Browser smoke checks, Playwright route mocks, synthetic wallet fixtures, read-only address inspection, or locally injected `localStorage` checkpoints do not establish live protocol execution.
- **Missing or degraded server fee routes**: Static-only hosts, HTML fallbacks on `/api/relay-fee` or `/api/cctp-fee`, failed `HEAD` capability markers, or active provider cooldowns cannot prove live pricing or end-to-end submission.
- **Deployment identity mismatch or unverified build**: `/api/deployment` or `<meta name="hyperion-deployment-commit">` disagrees with `src/config/testnet-deployment.json`, or the preview points to an archived or different router revision.
- **Unavailable or stale indexer**: `NEXT_PUBLIC_HYPERION_API_URL` is unset, unreachable, or lagging behind recent ledgers so Activity cannot confirm indexed transfer status.
- **Testnet-only scope**: Hyperion previews operate on Stellar Testnet and EVM testnets. Testnet assets have no cash value and preview checks do not certify third-party wallets or mainnet behavior.
