# Unsigned Stellar Testnet bridge walkthrough

This guide demonstrates how to prepare a bridge transfer in the Hyperion web app and inspect its review details **without approving or submitting a transaction**.

The application is configured for Stellar Testnet. Destination choices and live fee/route availability depend on the current deployment and provider responses. Treat the values below as illustrative form data, not a quote or a promise that a route is currently available.

## Before you start

- Open the Hyperion frontend in a browser.
- Use a Stellar wallet that is configured for **Testnet** if you want to inspect wallet-connected balances. You can also explore the form without connecting a wallet, but balance-dependent checks and review availability may be limited.
- Use only test data. Do not enter a mainnet account or expect this walkthrough to move funds.

## Prepare the bridge form

1. **Choose the destination network and receive token.** Open the destination selector and choose one of the currently enabled test networks and a supported receive token. The available route options are deployment-dependent; a disabled option is not available for the selected destination.
2. **Choose the source asset.** Open *Choose source token*. The picker identifies Stellar assets by code and issuer, not just by symbol. Select the asset whose issuer and trustline match the account you intend to use. Native XLM has no issuer.
3. **Enter an amount.** For a walkthrough, use a small illustrative amount such as `1`. The form validates decimal precision and checks the current spendable balance, route liquidity and fee budget. The amount may be rejected if the live account or route cannot support it.
4. **Enter a destination recipient.** Use a syntactically valid address for the selected destination network. For example, an EVM destination expects a 20-byte hexadecimal address beginning with `0x`. The recipient format must match the selected network.
5. **Wait for live checks.** The app reads route pricing and network state, then simulates the source operation where required. A loading state is not a quote. If a provider read fails or a fee is unknown, the app should show that state rather than treating the fee as zero. Refresh/retry only after the UI makes that action available.

## Inspect the review screen

When the form is valid and the live checks pass, choose the review action. Read the review carefully:

- Confirm the source asset and amount.
- Confirm the destination network, receive token and recipient.
- Review the protocol fee, forwarding/relay budget, source network/resource fees and minimum expected destination amount where those values are available.
- Distinguish exact amounts from estimates, maximum budgets and minimum outputs. An estimate is not a guaranteed final charge or destination receipt.
- Check any trustline reserve or projected spendable-XLM disclosure before proceeding.

The review is a snapshot of the intent that would be presented to the wallet. If the quote, account, route or deployment changes, the review may be invalidated and must be prepared again.

## Where wallet approval begins

**Stop at the review screen for this walkthrough. Do not press the final approval/continue action.**

The transaction boundary begins when the app advances from review into its wallet-approval flow (the wallet prompt / signing phase). At that point the wallet may ask the user to approve signing a Stellar Testnet transaction. This guide intentionally does not approve a wallet prompt, sign an envelope, broadcast a transaction, or claim destination delivery.

Closing the review or leaving the page before wallet approval does not create a bridge transfer. A displayed quote, simulation or review is not evidence that funds were sent.

## Troubleshooting

- **No route or fee is available:** the selected destination may be disabled, or the provider may be temporarily unavailable. Do not infer a zero fee.
- **Insufficient balance / reserve:** reduce the illustrative amount or choose an asset/account with sufficient spendable balance. Do not ignore reserve and liability disclosures.
- **Recipient validation fails:** verify that the address format matches the selected destination network.
- **Wallet network mismatch:** switch the wallet to Stellar Testnet before attempting any approval.
- **Quote changes while reviewing:** refresh the quote and inspect a newly generated review; never rely on stale fee values.

This walkthrough is deliberately unsigned and read-only. For actual testnet acceptance, follow the repository's separately documented test procedures and retain the resulting transaction evidence.
