import type { PendingSigningRequest, SigningOperation } from "./sdk";
import type { WalletReturnNotice } from "./return";
export type StellarApprovalOperation = "conversion" | "bridge" | "claim-settlement";
export type { WalletReturnNotice, WalletReturnState } from "./return";

export interface WalletApprovalProvenance {
  account: string;
  network: string;
  operation: StellarApprovalOperation;
  /** When the current review was generated. Distinct from the quote provider observation time. */
  reviewedAt?: string;
}

export type WalletInteractionMode = "connected" | "read-only" | "disconnected";

/**
 * Describes how much is known about the adapter without issuing a signature request.
 *
 * - "unavailable" — no wallet has ever been selected in this session; the extension or popup
 *   has not been contacted at all.
 * - "responding" — the adapter answered the most recent non-signing query (address or network).
 * - "unresponsive" — the adapter was selected but its last non-signing query timed out or
 *   threw before returning a result.
 * - "disconnected" — the user (or the app) explicitly disconnected; the session is clean.
 */
export type WalletAdapterStatus = "unavailable" | "responding" | "unresponsive" | "disconnected";

/** A read-only snapshot of the wallet connection suitable for a status panel.
 *  Every field is derived from existing context state; nothing here issues a signature. */
export interface WalletConnectionStatusSnapshot {
  /** The human-readable wallet name, or null when no wallet is selected. */
  walletName: string | null;
  /** The network passphrase the adapter last reported, or null when unavailable. */
  reportedNetwork: string | null;
  /** Whether the adapter is reachable without issuing a signing request. */
  adapterStatus: WalletAdapterStatus;
  /** The current interaction mode. */
  mode: WalletInteractionMode;
  /** Short address for display, or null. */
  shortAddress: string | null;
  /** The network mismatch message when the wallet is on the wrong network, or null. */
  networkMismatch: string | null;
}

export interface StellarWalletContextValue {
  address: string | null;
  shortAddress: string | null;
  viewedAddress: string | null;
  connectedAddress: string | null;
  walletId: string | null;
  isConnected: boolean;
  isConnecting: boolean;
  isSigning: boolean;
  isReadOnly: boolean;
  mode: WalletInteractionMode;
  reconciliationRequired: boolean;
  error: string | null;
  readOnlyError: string | null;
  /** Whether the adapter answered the most recent non-signing probe. Never triggers a signature. */
  adapterStatus: WalletAdapterStatus;
  /** The network passphrase most recently reported by the adapter, or null when not available. */
  reportedNetwork: string | null;
  // True only when the wallet is connected and its reported network agrees with Stellar Testnet.
  // If the RPC network and the wallet network disagree, the state must never be ready.
  isReady: boolean;
  // Non-null when the wallet reports a network that is not Stellar Testnet, or when the wallet
  // network and the RPC network are known to disagree. Signing is blocked while this is set.
  // The message is actionable: it names what the user must do to resolve the mismatch.
  networkMismatch: string | null;
  rememberedWallet: string | null;
  preferenceError: string | null;
  clearRememberedWallet: () => void;
  pendingSigningRequest: PendingSigningRequest | null;
  walletReturn: WalletReturnNotice | null;
  clearWalletReturn: () => void;
  connect: () => Promise<string | null>;
  disconnect: () => Promise<void>;
  inspectAddress: (address: string) => Promise<boolean>;
  clearReadOnly: () => void;
  reconcileMode: (target: "connected" | "viewed") => void;
  reconcileToConnected: () => void;
  reconcileToViewed: () => void;
  setReadOnlyError: (error: string | null) => void;
  signTransaction: (
    xdr: string,
    opts?: {
      networkPassphrase?: string;
      operation?: SigningOperation;
      approval?: WalletApprovalProvenance;
    },
  ) => Promise<{ signedTxXdr: string }>;
  // Explicitly abandons any outstanding signature request(s), resolving them to a clear failure
  // instead of leaving the signing controls locked. Never resubmits and never assumes success.
  cancelSignature: () => void;
}
