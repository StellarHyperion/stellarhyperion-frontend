import { formatUnits } from "@hyperion/protocol";
import { useEffect, useRef, useState } from "react";
import type { TransactionPhase } from "../../contracts/stellar";
import type { WalletApprovalProvenance } from "../../wallets/stellar";
import styles from "./Bridge.module.css";

export type ExactAmountKind = "exact" | "estimate" | "maximum" | "minimum";

export interface ExactApprovalAmount {
  readonly label: string;
  readonly raw: bigint;
  readonly decimals: number | null;
  readonly unit: string;
  readonly kind?: ExactAmountKind;
}

export interface FormattedExactAmountDetail {
  readonly formatted: string;
  readonly baseUnits: string;
  readonly precision: string;
  readonly kindLabel: string;
}

const KIND_LABELS: Record<ExactAmountKind, string> = {
  exact: "Exact approval input",
  maximum: "Maximum approval input",
  minimum: "Minimum expected output",
  estimate: "Display estimate (not an exact approval input)",
};

export function formatExactAmountDetail(entry: ExactApprovalAmount): FormattedExactAmountDetail {
  const decimals = entry.decimals;
  const hasDecimals =
    decimals !== null && Number.isSafeInteger(decimals) && decimals >= 0 && decimals <= 255;
  const formatted = hasDecimals
    ? `${formatUnits(entry.raw, decimals)} ${entry.unit}`
    : `${entry.raw.toString()} base units (${entry.unit})`;
  const baseUnits = `${entry.raw.toString()} base units`;
  const precision = hasDecimals
    ? `${decimals} decimal ${decimals === 1 ? "place" : "places"}`
    : "Decimal precision unknown";
  const kindLabel = KIND_LABELS[entry.kind ?? "exact"];
  return { formatted, baseUnits, precision, kindLabel };
}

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
  const [announcement, setAnnouncement] = useState(
    "Review ready. Check the transfer details before approving.",
  );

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
  amounts,
}: {
  approval: WalletApprovalProvenance;
  issuer?: string;
  amounts?: readonly ExactApprovalAmount[];
}) {
  return (
    <>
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
      {amounts && amounts.length > 0 && (
        <details className={styles.assetNote} aria-label="Exact approval amounts">
          <summary>Exact amounts (base units and decimal precision)</summary>
          <p className={styles.reviewNote}>
            Raw integer base units and decimal precision for each amount in this review. Display
            estimates are marked separately and are not exact wallet approval inputs.
          </p>
          <dl className={styles.exactAmounts}>
            {amounts.map((entry, index) => {
              const detail = formatExactAmountDetail(entry);
              return (
                <div key={`${entry.label}-${index}`}>
                  <dt>{entry.label}</dt>
                  <dd>
                    <span>{detail.formatted}</span>
                    <span>
                      {detail.baseUnits}, {detail.precision}
                    </span>
                    <span>{detail.kindLabel}</span>
                  </dd>
                </div>
              );
            })}
          </dl>
        </details>
      )}
    </>
  );
}
