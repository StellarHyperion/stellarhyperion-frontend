"use client";

import { useStellarWallet } from "../../wallets/stellar";
import { STELLAR_WALLETS } from "../../wallets/stellar/sdk";
import { deriveConnectionStatus } from "./WalletConnectionStatus";
import styles from "./WalletConnectionStatus.module.css";

const STATUS_LABELS: Record<string, string> = {
  connected: "Connected",
  connecting: "Connecting…",
  "network-error": "Wrong network",
  "read-only": "Read-only",
  unavailable: "Unavailable",
  disconnected: "Disconnected",
};

/**
 * Read-only panel that displays the wallet connection status derived from the
 * StellarWalletContext. It shows the selected wallet name, the runtime-reported
 * network, and whether the adapter is responding. No signature or access request
 * is ever issued.
 */
export function WalletConnectionStatusPanel() {
  const wallet = useStellarWallet();

  const walletName =
    wallet.walletId !== null
      ? (STELLAR_WALLETS.find((w) => w.id === wallet.walletId)?.name ?? wallet.walletId)
      : null;

  const status = deriveConnectionStatus({
    isConnecting: wallet.isConnecting,
    isConnected: wallet.isConnected,
    isReadOnly: wallet.isReadOnly,
    walletId: wallet.walletId,
    walletName,
    address: wallet.address,
    connectedAddress: wallet.connectedAddress,
    networkMismatch: wallet.networkMismatch,
    error: wallet.error,
  });

  return (
    <section
      className={styles.panel}
      aria-label="Wallet connection status"
      data-testid="wallet-connection-status"
    >
      <div className={styles.row}>
        <span className={styles.label}>Status</span>
        <span
          className={styles.badge}
          data-kind={status.kind}
          role="status"
          aria-live="polite"
          aria-label={`Wallet status: ${STATUS_LABELS[status.kind] ?? status.kind}`}
        >
          {STATUS_LABELS[status.kind] ?? status.kind}
        </span>
      </div>

      <div className={styles.row}>
        <span className={styles.label}>Wallet</span>
        <span className={styles.value}>
          {status.walletName ?? (status.kind === "read-only" ? "None (read-only)" : "None")}
        </span>
      </div>

      <div className={styles.row}>
        <span className={styles.label}>Network</span>
        <span className={styles.value}>
          {status.kind === "network-error"
            ? "Mismatch"
            : status.network ?? "—"}
        </span>
      </div>

      <div className={styles.row}>
        <span className={styles.label}>Adapter</span>
        <span className={styles.value}>
          {status.adapterResponding ? "Responding" : "—"}
        </span>
      </div>

      {status.kind === "network-error" && status.network && (
        <p className={styles.networkAlert} role="alert">
          {status.network}
        </p>
      )}
    </section>
  );
}
