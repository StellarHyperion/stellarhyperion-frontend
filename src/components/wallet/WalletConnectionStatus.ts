/**
 * Derives a discriminated connection status from the read-only fields exposed by
 * StellarWalletContextValue. No signature or access request is issued and no context
 * state is modified.
 *
 * The five statuses are mutually exclusive and cover every observable state:
 *
 *   connecting     – a connection attempt is in progress (picker open / authorizing)
 *   connected      – a wallet adapter holds an active address and the network agrees
 *   network-error  – connected but the wallet reports the wrong network (signing blocked)
 *   read-only      – an address is being inspected without a live wallet connection
 *   unavailable    – the adapter was connected but stopped responding (address lost mid-session)
 *   disconnected   – no address and no connection attempt under way (clean initial state)
 *
 * "unavailable" is distinct from "disconnected": unavailable means the context previously had
 * an address but the adapter is no longer responding (e.g. extension removed or account
 * switched away), while disconnected is the initial or explicitly-cleared state.
 */

export type WalletConnectionStatusKind =
  | "connecting"
  | "connected"
  | "network-error"
  | "read-only"
  | "unavailable"
  | "disconnected";

export interface WalletConnectionStatusInfo {
  kind: WalletConnectionStatusKind;
  /** Display name of the selected wallet adapter, or null when none is selected. */
  walletName: string | null;
  /**
   * Runtime-reported network label. "Stellar Testnet" when the adapter confirms the correct
   * network, the mismatch message when the adapter is on the wrong network, and null when the
   * adapter does not expose a network query API or no adapter is active.
   */
  network: string | null;
  /**
   * True when the adapter has been queried and confirmed it is responding. False when the
   * adapter is absent, unreachable, or no query has been made yet.
   */
  adapterResponding: boolean;
}

/** Minimal slice of StellarWalletContextValue that this derivation requires. */
export interface WalletStatusInputs {
  isConnecting: boolean;
  isConnected: boolean;
  isReadOnly: boolean;
  walletId: string | null;
  walletName: string | null;
  address: string | null;
  connectedAddress: string | null;
  networkMismatch: string | null;
  error: string | null;
}

export function deriveConnectionStatus(inputs: WalletStatusInputs): WalletConnectionStatusInfo {
  const { isConnecting, isConnected, isReadOnly, walletName, address, networkMismatch, error } =
    inputs;

  // A connection attempt is in progress (picker open or authorizing a wallet).
  if (isConnecting) {
    return {
      kind: "connecting",
      walletName: walletName ?? null,
      network: null,
      adapterResponding: false,
    };
  }

  // A live wallet adapter holds the address and reports the correct network.
  if (isConnected && !networkMismatch) {
    return {
      kind: "connected",
      walletName: walletName ?? null,
      network: "Stellar Testnet",
      adapterResponding: true,
    };
  }

  // A live wallet adapter holds the address but is on the wrong network.
  if (isConnected && networkMismatch) {
    return {
      kind: "network-error",
      walletName: walletName ?? null,
      network: networkMismatch,
      adapterResponding: true,
    };
  }

  // An address is being viewed without a live adapter connection.
  if (isReadOnly && address !== null) {
    return {
      kind: "read-only",
      walletName: null,
      network: null,
      adapterResponding: false,
    };
  }

  // The adapter previously held an address but is no longer responding (e.g. extension
  // removed, account switched, or poll-detected loss). The error field carries the message
  // set by invalidateAccount. This is distinct from a clean disconnection.
  if (!isConnected && !isReadOnly && address === null && error !== null) {
    return {
      kind: "unavailable",
      walletName: walletName ?? null,
      network: null,
      adapterResponding: false,
    };
  }

  // Clean initial state or after an explicit disconnect: no address, no error, no attempt.
  return {
    kind: "disconnected",
    walletName: null,
    network: null,
    adapterResponding: false,
  };
}
