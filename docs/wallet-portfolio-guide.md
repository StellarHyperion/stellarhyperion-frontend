# Reading the Stellar wallet portfolio

The wallet portfolio sidebar (`src/components/wallet/WalletPortfolio.tsx`) lists classic **Stellar Testnet** holdings for the connected or inspected account and calculates an indicative total in **testnet USDC**.

Testnet balances and estimates have no cash value.

## 1. Valuation rules and limits

Portfolio valuation in `src/lib/wallet-portfolio.ts` applies the following rules:

- **Exact 7-decimal units**: Balances and estimated values use Stellar's 7-decimal stroop precision (`formatUnits(..., 7)`). Holdings must be positive, match up to 12 integer digits and 7 fractional digits, and fit within signed 64-bit integer bounds.
- **Canonical testnet USDC at face value**: Canonical testnet `USDC` is counted 1:1 at its reported balance without requesting a conversion quote.
- **Up to 8 priced non-canonical assets per refresh**: At most 8 non-canonical holdings with a `native` or `present` trustline are priced per refresh, prioritized with native `XLM` first and queried in batches of 3.
- **Unpriced assets stay visible**: Any holding beyond the 8-asset cap, with a non-present trustline (such as frozen), or whose Stellar conversion quote fails or returns zero is marked `Not priced` and excluded from the total.
- **Header total states**:
  - When every holding has a value (or the wallet has no supported assets), the header reads **Estimated total**.
  - When one or more holdings have no estimate, the header reads **Priced holdings** and notes how many assets are excluded.
  - When every holding in a non-empty wallet is unpriced, the header total displays **Unavailable**.

## 2. Example with raw holdings, estimated values, and an unpriced asset

The synthetic example below illustrates how exact 7-decimal display units appear in the portfolio when one asset cannot be priced:

| Asset | Issuer label | Raw holding (7 decimals) | Estimated value |
| --- | --- | --- | --- |
| `USDC` | Canonical testnet issuer | `12.5000000` | `12.5000000 USDC` |
| `XLM` | `Stellar` | `20.0000000` | `15.0000010 USDC` |
| `TST` | `GBBD47...FLA5` | `5.0000000` | `Not priced` |

In this example:

- The header label is **Priced holdings** and the total displays `27.5000010 testnet USDC` (`12.5000000 + 15.0000010`).
- Below the header, the portfolio notes: `1 asset has no estimate and is excluded.`
- The `TST` row still shows its raw `5.0000000` testnet balance alongside `Not priced`, so a missing or failed valuation never hides the underlying holding.

## 3. Why portfolio values differ from a prepared bridge quote

An estimated portfolio value is an indicative Stellar-side reading and will normally differ from the amount in a prepared bridge quote for several reasons:

1. **Full holding vs. transfer and spendable amounts**: The portfolio values the entire reported holding (`balance`). A prepared bridge quote prices only the amount you choose to send, and spendable checks deduct Stellar base reserves, open-offer selling liabilities, and network fee margins.
2. **Stellar conversion path only vs. cross-chain bridge fees**: Portfolio estimates use `quoteConversion(...).pathComparison.selectedOutput` (a Stellar path-payment estimate into testnet USDC). A prepared bridge quote also accounts for the 30 basis point (0.3%) Hyperion protocol fee, Axelar ITS XLM relay gas or Circle CCTP forwarding fees, 10% relay budget headroom, and 0.5% conversion slippage tolerance.
3. **Token decimal precision across chains**: Portfolio values are shown in 7-decimal `testnet USDC`, whereas native destination USDC on Circle CCTP lanes uses 6 decimals.
4. **Canonical face value and quote timing**: Canonical testnet `USDC` is always counted at face amount in the portfolio, while non-canonical assets are quoted independently at portfolio refresh time rather than locked to a bridge quote's live observation timestamp.
