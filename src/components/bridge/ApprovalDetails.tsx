import { useEffect, useState } from "react";
import type { WalletApprovalProvenance } from "../../wallets/stellar";
import { quoteFreshness, type LiveQuote } from "../../contracts";
import styles from "./Bridge.module.css";

function formatReviewTime(value: string): string {
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toLocaleString() : value;
}

function observationAge(observedAt: string, now: number): string {
  const observed = Date.parse(observedAt);
  if (!Number.isFinite(observed) || observed > now) return "age unknown";
  const seconds = Math.floor((now - observed) / 1000);
  if (seconds === 0) return "just observed";
  return `${seconds} ${seconds === 1 ? "second" : "seconds"} old`;
}

export function ApprovalDetails({
  approval,
  issuer,
  quote,
  now,
}: {
  approval: WalletApprovalProvenance;
  issuer?: string;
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
  );
}
