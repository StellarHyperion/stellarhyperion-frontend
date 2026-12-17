"use client";

import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { useStellarWallet } from "../../wallets/stellar";
import { WalletReturnNotice } from "../../wallets/stellar/WalletReturnNotice";
import { Dialog } from "../common/Dialog";
import WalletActivity from "./WalletActivity";
import { WalletIdenticon } from "./WalletIdenticon";
import WalletPortfolio from "./WalletPortfolio";
import styles from "./StellarWalletButton.module.css";

const views = ["Assets", "Hyperion", "Network"] as const;

export function StellarWalletButton() {
  const wallet = useStellarWallet();
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<(typeof views)[number]>("Assets");
  const account = wallet.address;
  const manageWallet = wallet.isConnected || wallet.isReadOnly;
  const close = () => {
    setOpen(false);
  };

  return (
    <div className={styles.container}>
      <button
        type="button"
        className={manageWallet ? styles.avatar : styles.connect}
        aria-label={manageWallet ? "Open wallet portfolio" : undefined}
        aria-haspopup={manageWallet ? "dialog" : undefined}
        aria-expanded={manageWallet ? open : undefined}
        disabled={!manageWallet && wallet.isConnecting}
        onClick={() => {
          if (manageWallet) {
            setView("Assets");
            setOpen(true);
          } else void wallet.connect();
        }}
      >
        {manageWallet && account ? (
          <WalletIdenticon account={account} />
        ) : wallet.isConnecting ? (
          "Connecting…"
        ) : (
          "Connect wallet"
        )}
      </button>
      {open && manageWallet && account && (
        <Dialog title="Wallet portfolio" onClose={close} placement="end">
          <div className={styles.identity}>
            <WalletIdenticon account={account} />
            <code title={account}>{wallet.shortAddress}</code>
            <button
              type="button"
              onClick={() => {
                if (wallet.isReadOnly) wallet.clearReadOnly();
                else void wallet.disconnect();
                close();
              }}
            >
              {wallet.isReadOnly ? "Exit inspection" : "Disconnect"}
            </button>
          </div>
          <p className={styles.note}>
            {wallet.isReadOnly
              ? "This account is being viewed read-only. Closing this panel keeps the view available and does not change any wallet connection."
              : "Closing this panel only hides it; the site stays connected to your wallet until you choose Disconnect."}
          </p>
          <WalletReturnNotice notice={wallet.walletReturn} onDismiss={wallet.clearWalletReturn} />
          {wallet.isReadOnly && <p>Read-only inspection</p>}
          {wallet.reconciliationRequired && (
            <div className={styles.actions} role="region" aria-label="Mode reconciliation">
              <p>The connected wallet differs from the address being viewed.</p>
              <button type="button" onClick={wallet.reconcileToConnected}>
                Use connected wallet
              </button>
              <button type="button" onClick={wallet.reconcileToViewed}>
                Keep viewing address
              </button>
            </div>
          )}
          {wallet.pendingSigningRequest && (
            <div className={styles.actions}>
              <p role="status">Waiting for wallet approval.</p>
              <button type="button" onClick={wallet.cancelSignature}>
                Stop waiting for signature
              </button>
            </div>
          )}
          <div className={styles.networkSelect}>
            <select aria-label="Stellar network" defaultValue="testnet">
              <option value="testnet">Stellar Testnet</option>
              <option value="mainnet" disabled>
                Stellar Mainnet (coming soon)
              </option>
            </select>
            <ChevronDown size={14} aria-hidden="true" />
          </div>
          {wallet.networkMismatch ? (
            <p role="alert">{wallet.networkMismatch}</p>
          ) : (
            <>
              <div className={styles.views} role="group" aria-label="Portfolio view">
                {views.map((item) => (
                  <button
                    key={item}
                    type="button"
                    aria-pressed={view === item}
                    onClick={() => {
                      setView(item);
                    }}
                  >
                    {item}
                  </button>
                ))}
              </div>
              <section
                key={`${account}:${view}`}
                className={styles.view}
                aria-label={view === "Assets" ? "Balances" : `${view} activity`}
              >
                {view === "Assets" ? (
                  <WalletPortfolio account={account} onNavigate={close} />
                ) : (
                  <WalletActivity account={account} source={view} onNavigate={close} />
                )}
              </section>
            </>
          )}
        </Dialog>
      )}
    </div>
  );
}
