import type { FormattedTransfer } from "../api/backend";
import type { ActivityTimeMode } from "./activity-time";

export interface ActivityDayGroup {
  readonly dayKey: string;
  readonly label: string;
  readonly transfers: readonly FormattedTransfer[];
}

/**
 * Returns the calendar day key (YYYY-MM-DD) for an ISO observation timestamp
 * in either local time or UTC.
 */
export function observedCalendarDayKey(
  observedAt: string,
  timeMode: ActivityTimeMode = "local",
): string {
  const date = new Date(observedAt);
  if (!Number.isFinite(date.getTime())) return "unknown";
  const year = String(timeMode === "utc" ? date.getUTCFullYear() : date.getFullYear());
  const month = String((timeMode === "utc" ? date.getUTCMonth() : date.getMonth()) + 1).padStart(
    2,
    "0",
  );
  const day = String(timeMode === "utc" ? date.getUTCDate() : date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatCalendarDayLabel(
  dayKey: string,
  timeMode: ActivityTimeMode = "local",
): string {
  if (dayKey === "unknown") return "Unknown date";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) return dayKey;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (timeMode === "utc") {
    const utcDate = new Date(Date.UTC(year, month - 1, day));
    if (!Number.isFinite(utcDate.getTime())) return dayKey;
    const formatted = utcDate.toLocaleDateString(undefined, {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
    return `${formatted} (UTC)`;
  }
  const localDate = new Date(year, month - 1, day);
  if (!Number.isFinite(localDate.getTime())) return dayKey;
  return localDate.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Groups transfers by observed calendar day while preserving their canonical order.
 */
export function groupTransfersByObservedDay(
  transfers: readonly FormattedTransfer[],
  timeMode: ActivityTimeMode = "local",
): readonly ActivityDayGroup[] {
  const groups: { dayKey: string; label: string; transfers: FormattedTransfer[] }[] = [];
  for (const transfer of transfers) {
    const dayKey = observedCalendarDayKey(transfer.origin.observedAt, timeMode);
    const current = groups[groups.length - 1];
    if (current?.dayKey === dayKey) {
      current.transfers.push(transfer);
    } else {
      groups.push({
        dayKey,
        label: formatCalendarDayLabel(dayKey, timeMode),
        transfers: [transfer],
      });
    }
  }
  return groups;
}
