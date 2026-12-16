/**
 * Describes what the app observed when a hidden tab becomes visible again.
 *
 * Visibility is only a prompt to re-read existing state. It never proves that a wallet approved a
 * connection or a signature: only the adapter's actual response can change the connection.
 */
export type WalletReturnState =
  | "connection-pending"
  | "connection-failed"
  | "signing-pending"
  | "connected"
  | "signed"
  | "cancelled";

export interface WalletReturnSnapshot {
  readonly pickerOpen: boolean;
  readonly isConnecting: boolean;
  readonly authorizing: boolean;
  readonly connectionFailed: boolean;
  readonly isConnected: boolean;
  readonly pendingSigning: boolean;
  readonly signingOutcome?: "approved" | "cancelled" | null;
}

export interface WalletReturnNotice {
  readonly state: WalletReturnState;
  readonly title: string;
  readonly message: string;
}

export function detectWalletReturn(
  before: WalletReturnSnapshot,
  after: WalletReturnSnapshot,
): WalletReturnNotice | null {
  const activeBefore =
    before.pickerOpen ||
    before.isConnecting ||
    before.authorizing ||
    before.connectionFailed ||
    before.pendingSigning;
  const newlyConnected = after.isConnected && !before.isConnected;
  if (!activeBefore && !newlyConnected && !after.pendingSigning) return null;

  if (after.pendingSigning)
    return {
      state: "signing-pending",
      title: "Wallet return detected. Signature still pending",
      message:
        "You returned from the wallet app. The signature request is still waiting for a wallet response; returning to this page does not approve the transaction.",
    };
  if (after.isConnecting || after.authorizing)
    return {
      state: "connection-pending",
      title: "Wallet return detected. Connection still pending",
      message:
        "You returned from the wallet app. The connection request is still waiting for a wallet response; returning to this page does not approve the connection.",
    };
  if (after.connectionFailed)
    return {
      state: "connection-failed",
      title: "Wallet return detected after a cancelled connection",
      message:
        "The wallet did not approve the connection while you were away. No account was connected. Retry when you are ready or choose another wallet.",
    };
  if (
    after.isConnected &&
    (newlyConnected || before.pickerOpen || before.authorizing || before.isConnecting)
  )
    return {
      state: "connected",
      title: "Wallet return detected. Connection confirmed",
      message:
        "The wallet returned a confirmed account. Returning to this page did not approve the connection by itself.",
    };
  if (before.pendingSigning)
    return after.signingOutcome === "approved"
      ? {
          state: "signed",
          title: "Wallet return detected. Signature returned",
          message:
            "The wallet returned a signed response while you were away. Visibility alone was not treated as approval; the app keeps its normal verification and submission checks.",
        }
      : {
          state: "cancelled",
          title: "Wallet return detected after a cancelled signature request",
          message:
            "No wallet approval was received. Returning to this page did not sign or submit anything; review the transfer before trying again.",
        };
  return {
    state: "cancelled",
    title: "Wallet return detected without approval",
    message:
      "No wallet approval was received while you were away. No account was connected; choose a wallet when you are ready to try again.",
  };
}
