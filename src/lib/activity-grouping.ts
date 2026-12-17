import type { FormattedTransfer } from "../api/backend";

export interface ActivityDayGroup {
  readonly dayKey: string;
  readonly label: string;
  readonly transfers: readonly FormattedTransfer[];
}

/**
 * Returns the local calendar day key (YYYY-MM-DD) for an ISO observation timestamp.
 * Uses local year/month/day so local midnight boundaries are respected.
 */
export function observedCalendarDayKey(observedAt: string): string {
  const date = new Date(observedAt);
  if (!Number.isFinite(date.getTime())) return "unknown";
  const year = String(date.getFullYear());
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function formatCalendarDayLabel(dayKey: string): string {
  if (dayKey === "unknown") return "Unknown date";
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey);
  if (!match) return dayKey;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const localDate = new Date(year, month - 1, day);
  if (!Number.isFinite(localDate.getTime())) return dayKey;
  return localDate.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

/**
 * Groups transfers by observed local calendar day while preserving their canonical order.
 */
export function groupTransfersByObservedDay(
  transfers: readonly FormattedTransfer[],
): readonly ActivityDayGroup[] {
  const groups: { dayKey: string; label: string; transfers: FormattedTransfer[] }[] = [];
  for (const transfer of transfers) {
    const dayKey = observedCalendarDayKey(transfer.origin.observedAt);
    const current = groups[groups.length - 1];
    if (current?.dayKey === dayKey) {
      current.transfers.push(transfer);
    } else {
      groups.push({
        dayKey,
        label: formatCalendarDayLabel(dayKey),
        transfers: [transfer],
      });
    }
  }
  return groups;
}
