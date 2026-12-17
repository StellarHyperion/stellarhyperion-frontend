import { useEffect, useState } from "react";
import { formatUnits } from "@hyperion/protocol";
import type { TransactionPhase } from "../../contracts/stellar";
import type { WalletApprovalProvenance } from "../../wallets/stellar";
import { quoteFreshness, type LiveQuote } from "../../contracts";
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
  const announcement = busy
    ? approvalPhaseMessage(phase)
    : "Review ready. Check the transfer details before approving.";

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

export function formatReviewTime(value: string | number | Date): string {
  const time =
    value instanceof Date ? value.getTime() : typeof value === "number" ? value : Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toLocaleString() : String(value);
}

export function observationAge(observedAt: string, now: number | Date = Date.now()): string {
  const nowMs = now instanceof Date ? now.getTime() : Number(now);
  const observed = Date.parse(observedAt);
  if (!Number.isFinite(observed) || observed > nowMs) return "age unknown";
  const seconds = Math.floor((nowMs - observed) / 1000);
  if (seconds === 0) return "just observed";
  return `${seconds} ${seconds === 1 ? "second" : "seconds"} old`;
}

export function ApprovalDetails({
  approval,
  issuer,
  amounts,
  quote,
  now,
}: {
  approval: WalletApprovalProvenance;
  issuer?: string;
  amounts?: readonly ExactApprovalAmount[];
  quote?: Pick<LiveQuote, "observedAt" | "feeObservation">;
  now?: number;
}) {
  const [clock, setClock] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      setClock(Date.now());
    }, 1000);
    return () => {
      window.clearInterval(timer);
    };
  }, []);
  const currentTime = now ?? clock;
  const observedAt = quote?.observedAt;
  const freshness = quote ? quoteFreshness(quote, currentTime) : null;
  const freshnessNote =
    freshness === "stale" ? ", stale" : freshness === "unknown" ? ", freshness unknown" : "";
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
        {approval.reviewedAt && (
          <div>
            Review generated:{" "}
            <time dateTime={approval.reviewedAt}>{formatReviewTime(approval.reviewedAt)}</time>
          </div>
        )}
        {observedAt && (
          <div>
            Provider observation: <time dateTime={observedAt}>{formatReviewTime(observedAt)}</time>
            {` (${observationAge(observedAt, currentTime)}${freshnessNote})`}
          </div>
        )}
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

// Compatibility aliases for callers/tests that use alternate names for the
// review timestamp and elapsed quote age helpers.
export const formatReviewTimestamp = formatReviewTime;
export const formatObservationTime = formatReviewTime;
export const formatObservationTimestamp = formatReviewTime;
export const quoteAge = observationAge;
export const elapsedQuoteAge = observationAge;
export const formatQuoteAge = observationAge;
export const formatElapsedQuoteAge = observationAge;
