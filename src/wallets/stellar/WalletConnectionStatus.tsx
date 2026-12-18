"use client";

import { useWalletConnectionStatus } from "./context";
import { TESTNET } from "../../config/testnet";
import styles from "./WalletConnectionStatus.module.css";
import type { WalletAdapterStatus } from "./types";

function adapterStatusLabel(status: WalletAdapterStatus): string {
  switch (status) {
    case "responding":
      return "Responding";
    case "unresponsive":
      return "Not responding";
    case "disconnected":
      return "Disconnected";
    case "unavailable":
      return "Not connected";
  }
}

function networkLabel(passphrase: string | null): string {
  if (passphrase === null) return "—";
  if (passphrase === TESTNET.networkPassphrase) return "Stellar Testnet";
  // Trim the passphrase to a human-readable length for unrecognised networks.
  return passphrase.length > 48 ? `${passphrase.slice(0, 48)}…` : passphrase;
}

/**
 * Read-only panel displaying the current wallet connection state.
 *
 * Shows the selected wallet name, the network the adapter last reported, and whether
 * the adapter is responding — all without issuing a signature request. Renders nothing
 * when no wallet session has been started (adapterStatus is "unavailable" and no wallet
 * name is available), leaving the caller in control of empty-state presentation.
 */
export function WalletConnectionStatus() {
  const { walletName, reportedNetwork, adapterStatus, mode, shortAddress, networkMismatch } =
    useWalletConnectionStatus();

  // Nothing to show if no wallet has ever been selected or connected.
  if (adapterStatus === "unavailable" && walletName === null) return null;

  return (
    <section
      className={styles.panel}
      aria-label="Wallet connection status"
      data-connection-mode={mode}
    >
      <dl className={styles.row}>
        {walletName !== null && (
          <>
            <dt className={styles.label}>Wallet</dt>
            <dd className={styles.value}>{walletName}</dd>
          </>
        )}

        {shortAddress !== null && (
          <>
            <dt className={styles.label}>Address</dt>
            <dd className={styles.value}>
              <code>{shortAddress}</code>
            </dd>
          </>
        )}

        <dt className={styles.label}>Network</dt>
        <dd className={styles.value}>{networkLabel(reportedNetwork)}</dd>

        <dt className={styles.label}>Adapter</dt>
        <dd className={styles.value}>
          <span className={styles.badge} data-status={adapterStatus}>
            {adapterStatusLabel(adapterStatus)}
          </span>
        </dd>

        {networkMismatch !== null && (
          <p role="alert" className={styles.mismatch}>
            {networkMismatch}
          </p>
        )}
      </dl>
    </section>
  );
}
