import { useState } from "react";
import { Copy, Check } from "lucide-react";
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

export interface ApprovalInputSnapshot {
  readonly recipient: string;
  readonly amount: string;
}

export interface ApprovalInputDifference {
  readonly field: "recipient" | "amount";
  readonly previous: string;
  readonly current: string;
}

export function approvalInputDifferences(
  previous: ApprovalInputSnapshot,
  current: ApprovalInputSnapshot,
): readonly ApprovalInputDifference[] {
  const differences: ApprovalInputDifference[] = [];
  if (previous.recipient !== current.recipient) {
    differences.push({
      field: "recipient",
      previous: previous.recipient,
      current: current.recipient,
    });
  }
  if (previous.amount !== current.amount) {
    differences.push({
      field: "amount",
      previous: previous.amount,
      current: current.amount,
    });
  }
  return differences;
}

export function approvalInputChangeSummary(
  previous: ApprovalInputSnapshot,
  current: ApprovalInputSnapshot,
): string | null {
  const differences = approvalInputDifferences(previous, current);
  if (differences.length === 0) return null;

  const details = differences.map((difference) => {
    const label = difference.field === "recipient" ? "Recipient" : "Amount";
    return `${label} changed from ${difference.previous || "(empty)"} to ${difference.current || "(empty)"}`;
  });
  return `The reviewed transfer inputs changed: ${details.join("; ")}. Review the updated details before signing.`;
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

/**
 * A single copyable field in the public review report. Renders the value with a
 * copy button; never copies the surrounding context or any wallet identifier.
 */
function CopyableReviewField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      const clipboard = navigator.clipboard as Partial<Clipboard> | undefined;
      if (!clipboard?.writeText) throw new Error("Clipboard access is unavailable.");
      await clipboard.writeText(value);
      setCopied(true);
      setTimeout(() => {
        setCopied(false);
      }, 1500);
    } catch {
      // Silently fail — the value is visible and selectable for manual copy.
    }
  };
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <span className={styles.transactionIdentityValue}>
          <span className={styles.transactionHash}>{value}</span>
          <button
            type="button"
            className={styles.copyHash}
            aria-label={`Copy ${label}`}
            onClick={() => void copy()}
          >
            {copied ? (
              <Check size={13} aria-hidden="true" />
            ) : (
              <Copy size={13} aria-hidden="true" />
            )}
            <span>{copied ? "Copied" : "Copy"}</span>
          </button>
        </span>
      </dd>
    </div>
  );
}

/**
 * Returns the public review fields that may be shared for support — network,
 * operation, asset identity, and quoted base units. Wallet account and recipient
 * are always excluded: they are private identifiers, not public review inputs.
 */
export function publicReviewFields({
  approval,
  issuer,
  amounts,
}: {
  approval: Pick<WalletApprovalProvenance, "network" | "operation">;
  issuer?: string;
  amounts?: readonly ExactApprovalAmount[];
}): { label: string; value: string }[] {
  const fields: { label: string; value: string }[] = [];
  fields.push({ label: "Network", value: approval.network });
  fields.push({
    label: "Operation",
    value: approval.operation === "claim-settlement" ? "Claim settlement" : approval.operation,
  });
  if (issuer) {
    fields.push({ label: "Asset issuer", value: issuer });
  }
  if (amounts && amounts.length > 0) {
    for (const entry of amounts) {
      const kind = entry.kind ?? "exact";
      // Estimates are display values, not approval inputs — exclude them from
      // the public report to avoid misleading a support reader.
      if (kind === "estimate") continue;
      fields.push({
        label: entry.label,
        value: `${entry.raw.toString()} base units (${entry.unit})`,
      });
    }
  }
  return fields;
}

/**
 * A read-only report of the public inputs for this wallet review. Intended for
 * support: shows network, route/operation, asset identity, and quoted base units.
 * Wallet account and recipient are intentionally absent. No envelope copy is
 * provided; each field has its own copy action.
 */
export function ReviewInputsReport({
  approval,
  issuer,
  amounts,
}: {
  approval: WalletApprovalProvenance;
  issuer?: string;
  amounts?: readonly ExactApprovalAmount[];
}) {
  const fields = publicReviewFields({
    approval,
    ...(issuer !== undefined ? { issuer } : {}),
    ...(amounts !== undefined ? { amounts } : {}),
  });
  if (fields.length === 0) return null;
  return (
    <details className={styles.assetNote} aria-label="Public review inputs">
      <summary>Public review inputs (for support)</summary>
      <p className={styles.reviewNote}>
        Network, operation, asset identity, and quoted base units for this review. Wallet account
        and recipient are not shown here and are never included in a copy action.
      </p>
      <dl className={styles.exactAmounts}>
        {fields.map((field) => (
          <CopyableReviewField key={field.label} label={field.label} value={field.value} />
        ))}
      </dl>
    </details>
  );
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
        <div>
          Network: <bdi dir="ltr">{approval.network}</bdi>
        </div>
        <div>
          Operation:{" "}
          {approval.operation === "claim-settlement" ? "Claim settlement" : approval.operation}
        </div>
        {issuer && (
          <div>
            Source issuer: <bdi dir="ltr">{issuer}</bdi>
          </div>
        )}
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
      <ReviewInputsReport
        approval={approval}
        {...(issuer !== undefined ? { issuer } : {})}
        {...(amounts !== undefined ? { amounts } : {})}
      />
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
