# Testnet wallet setup troubleshooting reference

This reference covers the four wallet connection failures surfaced by the Stellar Testnet picker in
`src/wallets/stellar/context.tsx`, `src/wallets/stellar/capabilities.ts`, `src/wallets/stellar/sdk.ts`,
and `src/wallets/stellar/WalletConnectionRecovery.tsx`.

> [!CAUTION]
> **Never export, share, or paste your recovery phrase or secret key.**
> Hyperion only requests your public Stellar address and per-transaction approvals through your
> wallet adapter. If a prompt or site ever asks for your recovery phrase or secret seed, stop
> immediately.

## Reproducing the fake-adapter screenshots

All screenshots below are deterministic offline SVG fixtures generated from the fake-adapter
states defined in `scripts/render-wallet-troubleshooting-screenshots.mjs`:

```bash
node scripts/render-wallet-troubleshooting-screenshots.mjs
```

---

## 1. Missing extension

**What you see:**
- The wallet row status reports `extension not detected` (`missing_extension` in `walletAvailability`).
- Choosing the wallet raises `extension_unavailable` with:
  `This wallet extension is unavailable.`
- Action offered: `Install or reopen the wallet from its official website, then retry the connection.`
  along with `Open <Wallet> website`, `Retry <Wallet> connection`, and `Choose another wallet`.

**How to resolve:**
1. Install or re-enable the extension from the official **Open &lt;Wallet&gt; website** link in the picker.
2. Open the extension in your browser toolbar, then click **Retry &lt;Wallet&gt; connection**.
3. If you do not want to install an extension, use a popup-based wallet (Albedo or xBull) or inspect
   your `G...` public address in read-only mode.

![Fake-adapter screenshot of missing extension recovery](./images/wallet-troubleshooting-missing-extension.svg)

---

## 2. Unsupported platform

**What you see:**
- The wallet row status reports `unavailable here` (`unsupported` in `walletAvailability`).
- Extension APIs are not injected in the current browser or environment (for example, mobile
  browsers without extension support or restricted webviews).

**How to resolve:**
1. Switch to a supported desktop browser where the wallet extension is installed, or choose a
   popup-based wallet if supported in your browser.
2. To check balances or recovery state without signing, enter your `G...` public address in the
   **Inspect** form at the bottom of the picker (read-only mode). Do **not** paste a secret key or
   recovery phrase into any field.

![Fake-adapter screenshot of unsupported platform state](./images/wallet-troubleshooting-unsupported-platform.svg)

---

## 3. Rejected handshake

**What you see:**
- The wallet row is `installed` or `opens a wallet popup`, but the connection prompt is declined or
  closed before approval.
- `walletErrorGuidance` classifies the error as `access_denied` and displays:
  `Wallet access was declined.`
- Action offered: `Retry when you are ready to approve access, or choose another wallet.`
  (If the browser blocked the popup window, `popup_blocked` appears instead with instructions to
  allow popups for this site.)

**How to resolve:**
1. Click **Retry &lt;Wallet&gt; connection** and approve the site access prompt in your wallet.
2. If no prompt appears, check your browser's popup blocker and extension icon for a waiting badge.
3. Click **Choose another wallet** if you want to switch providers.

![Fake-adapter screenshot of rejected handshake recovery](./images/wallet-troubleshooting-rejected-handshake.svg)

---

## 4. Wrong network

**What you see:**
- The wallet is connected to Stellar Public (Mainnet) or another network instead of **Stellar Testnet**.
- `walletErrorGuidance` classifies the error as `network_mismatch` and displays:
  `The wallet is not connected to Stellar Testnet.`
- Signing is also blocked whenever `networkMismatch` is set in `StellarWalletProvider`.

**How to resolve:**
1. Open your wallet extension or popup settings and switch the active network to **Testnet**
   (`Test SDF Network ; September 2015`).
2. Return to the picker and click **Retry &lt;Wallet&gt; connection** (or reconnect from the wallet menu).
3. Verify the wallet portfolio header shows **Stellar Testnet** and no network mismatch alert remains.

![Fake-adapter screenshot of wrong network recovery](./images/wallet-troubleshooting-wrong-network.svg)
