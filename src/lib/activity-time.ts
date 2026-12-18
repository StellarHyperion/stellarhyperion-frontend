import type { FormattedTransfer } from "../api/backend";

export type ActivityTimeMode = "local" | "utc";

export function parseActivityInstant(value: string | null | undefined): Date | null {
  if (!value) return null;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return date;
}

/**
 * Formats an observed instant for Activity display in local time or UTC
 * without mutating or reinterpreting the underlying source instant.
 */
export function formatActivityTimestamp(
  value: string | null | undefined,
  mode: ActivityTimeMode,
): string {
  const date = parseActivityInstant(value);
  if (!date) return "Timestamp unavailable";
  if (mode === "utc") {
    return date
      .toISOString()
      .replace("T", " ")
      .replace(/\.\d{3}Z$/, " UTC");
  }
  return date.toLocaleString();
}

/**
 * Summarizes the observed time range of the currently matched transfers
 * in the selected display mode without reordering the transfer list.
 */
export function summarizeActivityTimeWindow(
  transfers: readonly FormattedTransfer[],
  mode: ActivityTimeMode,
): string | null {
  let minTime = Infinity;
  let maxTime = -Infinity;
  let minIso: string | null = null;
  let maxIso: string | null = null;

  for (const transfer of transfers) {
    const date = parseActivityInstant(transfer.origin.observedAt);
    if (!date) continue;
    const ms = date.getTime();
    if (ms < minTime) {
      minTime = ms;
      minIso = date.toISOString();
    }
    if (ms > maxTime) {
      maxTime = ms;
      maxIso = date.toISOString();
    }
  }

  if (!minIso || !maxIso) return null;
  if (minTime === maxTime) {
    return formatActivityTimestamp(minIso, mode);
  }
  return `${formatActivityTimestamp(minIso, mode)} to ${formatActivityTimestamp(maxIso, mode)}`;
}
