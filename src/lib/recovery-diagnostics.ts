import { importCheckpoint } from "../contracts/checkpoint";
import type { RecoveryAudit } from "./checkpoint-reconciliation";

export interface RecoveryDiagnosticRecord {
  readonly hash: string;
  readonly status: RecoveryAudit["records"][number]["status"];
  readonly source: RecoveryAudit["records"][number]["source"];
}

export type LookupObservationState = "unknown" | "cached" | "current";

export interface RecoveryLookupStatus {
  readonly state: LookupObservationState;
  readonly lastSuccessAt: string | null;
  readonly lastSuccessElapsed: string | null;
  readonly lastAttemptAt: string | null;
  readonly lastAttemptElapsed: string | null;
  readonly lastAttemptFailed: boolean;
}

export interface RecoveryDiagnosticReadings {
  readonly checkedAt: string;
  readonly elapsed: string;
  readonly comparison: RecoveryAudit["comparison"];
  readonly unresolved: boolean;
  readonly records: readonly RecoveryDiagnosticRecord[];
}

/** Absolute time stays unchanged; only the elapsed label uses the local clock. */
export function formatElapsedTime(checkedAt: string, now = Date.now()): string {
  const checked = Date.parse(checkedAt);
  if (!Number.isFinite(checked)) return "unknown";
  const seconds = Math.max(0, Math.floor((now - checked) / 1000));
  if (seconds < 5) return "just now";
  if (seconds < 60) return `${seconds} seconds ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? "" : "s"} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `${days} day${days === 1 ? "" : "s"} ago`;
}

export function recoveryDiagnosticReadings(
  audit: RecoveryAudit,
  now = Date.now(),
): RecoveryDiagnosticReadings {
  return {
    checkedAt: audit.checkedAt,
    elapsed: formatElapsedTime(audit.checkedAt, now),
    comparison: audit.comparison,
    unresolved: audit.unresolved,
    records: audit.records.map((record) => ({
      hash: importCheckpoint(record.metadata)?.txHash ?? "",
      status: record.status,
      source: record.source,
    })),
  };
}

/**
 * Separates the last successful checkpoint lookup from the latest refresh attempt
 * so a failed refresh preserves earlier evidence while still reporting when it failed.
 */
export function recoveryLookupStatus(
  lastSuccessAt: string | null,
  lastAttemptAt: string | null,
  lastAttemptFailed: boolean,
  now = Date.now(),
): RecoveryLookupStatus {
  const hasSuccess = lastSuccessAt !== null && Number.isFinite(Date.parse(lastSuccessAt));
  const hasAttempt = lastAttemptAt !== null && Number.isFinite(Date.parse(lastAttemptAt));
  const state: LookupObservationState = !hasSuccess
    ? "unknown"
    : lastAttemptFailed
      ? "cached"
      : "current";
  return {
    state,
    lastSuccessAt: hasSuccess ? lastSuccessAt : null,
    lastSuccessElapsed: hasSuccess ? formatElapsedTime(lastSuccessAt, now) : null,
    lastAttemptAt: hasAttempt ? lastAttemptAt : null,
    lastAttemptElapsed: hasAttempt ? formatElapsedTime(lastAttemptAt, now) : null,
    lastAttemptFailed,
  };
}
