import { useEffect, useRef, useState } from "react";
import type { TransactionPhase } from "../../contracts/stellar";
import type { WalletApprovalProvenance } from "../../wallets/stellar";
import styles from "./Bridge.module.css";

export function approvalPhaseMessage(phase: TransactionPhase | null): string {
  switch (phase) {
    case "signing":
      return "Waiting for wallet approval. Review the transaction details before confirming in your wallet.";
    case "submitting":
      return "Submitting the signed transaction to Stellar.";
    case "pending":
      return "Checking source transaction status on Stellar. Destination delivery is tracked separately.";
    case "confirmed":
      return "Source transaction confirmed on Stellar. Destination delivery is tracked separately.";
    case "preparing":
    case null:
      return "Preparing the reviewed transfer.";
  }
}

export function shouldAnnounceApprovalPhase(previous: string | null, next: string): boolean {
  return previous !== next;
}

/** A live status that only changes when the meaningful approval phase changes. */
export function ApprovalPhaseStatus({
  busy,
  phase,
}: {
  busy: boolean;
  phase: TransactionPhase | null;
}) {
  const lastAnnouncement = useRef<string | null>(null);
  const [announcement, setAnnouncement] = useState("Review ready. Check the transfer details before approving.");

  useEffect(() => {
    if (!busy) {
      lastAnnouncement.current = null;
      setAnnouncement("Review ready. Check the transfer details before approving.");
      return;
    }
    const next = approvalPhaseMessage(phase);
    if (!shouldAnnounceApprovalPhase(lastAnnouncement.current, next)) return;
    lastAnnouncement.current = next;
    setAnnouncement(next);
  }, [busy, phase]);

  return (
    <p
      id="approval-phase-status"
      className={styles.reviewNote}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {announcement}
    </p>
  );
}

export function ApprovalDetails({
  approval,
  issuer,
}: {
  approval: WalletApprovalProvenance;
  issuer?: string;
}) {
  return (
    <details className={styles.assetNote}>
      <summary>Wallet approval details</summary>
      <div>Account: {approval.account}</div>
      <div>Network: {approval.network}</div>
      <div>
        Operation:{" "}
        {approval.operation === "claim-settlement" ? "Claim settlement" : approval.operation}
      </div>
      {issuer && <div>Source issuer: {issuer}</div>}
    </details>
  );
}
