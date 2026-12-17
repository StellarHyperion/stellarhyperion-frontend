# Reading the Stellar asset picker

The source picker lists assets on **Stellar Testnet**. It does not treat a ticker as a unique
asset identifier. Read the row label and inspect the details before choosing an asset.

The picker also keeps up to five recently selected public asset identities in this browser,
scoped to the current Stellar network. It saves only the asset code and issuer, not balances or
transfer data. A saved identity is not a fresh issuer verification; inspect the issuer before
choosing it. **Clear history** removes only this picker history; it does not affect pending transfer
checkpoints or recovery data.

## 1. Asset code and issuer

- **Asset code** is the ticker or code, such as `USDC` or `TST`.
- **Issuer** is the Stellar account that issued a credit asset. Two assets can both be named
  `TST` (or even `USDC`) and still be different assets because their issuer accounts differ.
- The short issuer fragment in a row is a quick visual hint, not a complete identity check.
  Open **Inspect issuer and trustline** and verify the full issuer address when the distinction
  matters. Use the copy button to copy the exact address. Close the identity view with Escape or
  by clicking outside it to return to the same search and list position.
- Native **XLM** has no issuer. The picker labels it as Stellar Lumens.

Issuer source and trustline labels describe what the app knows about that asset. They are
verification context, not endorsements of an issuer or a guarantee that an asset is safe or
redeemable.

## 2. Total balance, held amount, and spendable estimate

- **Total balance** is the account's reported holding.
- **Held in open offers** (selling liabilities) is committed to outstanding Stellar offers and
  cannot also be spent by a new transfer.
- **Spendable estimate** is the app's estimate after accounting for known liabilities and, for
  native XLM, the protocol reserve and fee margin. It can therefore be lower than total balance.
- **Minimum reserve** is the XLM that must remain reserved for the account's entries and
  sponsorship obligations. It is not an additional token holding.

The asset row displays the spendable estimate when the picker has one. Open the identity view to
see the total balance, held amount, reserve and estimate separately.

## 3. When an estimate is unavailable

"Spendable unavailable" means the app could not verify the live information needed to calculate
a safe spendable amount, such as the account's reserve or network fee parameters. It does **not**
mean the wallet has zero tokens, and it does not mean the full total balance is safe to spend.
Refresh the account data and review the details again before starting a transfer.

## 4. Recently selected assets

The picker keeps up to five previously selected public asset identities in this browser, scoped to
the current Stellar network. It saves only the asset code and issuer (or the native XLM identity),
not balances or wallet data. Use **Clear history** in the picker to remove this list. Clearing
recent assets does not change or remove any transfer recovery checkpoint.

## 5. Offline example

The screenshot below is a static, offline illustration made only from synthetic test holdings.
The account fragments and amounts are fictional and do not identify a real wallet.

![Stellar asset picker showing synthetic holdings, duplicate TST codes with different issuers, total balance, held liabilities, spendable estimates and unavailable reserve data](./images/asset-picker-synthetic-holdings.svg)

In this example, the two `TST` rows are separate issuer-qualified assets. The first has an
open-offer liability, so its spendable estimate is lower than its total balance. The XLM row has
an unavailable estimate because the example account's reserve information could not be confirmed.
