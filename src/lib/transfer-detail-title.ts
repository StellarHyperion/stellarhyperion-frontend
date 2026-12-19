/**
 * Browser titles for the transfer routes.
 *
 * Activity and a single transfer detail need different titles so a browser history entry, a tab
 * and a screen reader all say which one is open. Titles never include a transaction hash: the hash
 * is already the route, and a 64 character string is not a useful label.
 */

export const APP_NAME = "Hyperion";
export const TRANSFER_ACTIVITY_TITLE = "Activity";
export const TRANSFER_DETAIL_TITLE = "Transfer detail";
export const TRANSFER_DETAIL_MISSING_TITLE = "Transfer not found";

export function transferDetailTitle(options: {
  readonly loading: boolean;
  readonly found: boolean;
}): string {
  if (options.loading || options.found) return TRANSFER_DETAIL_TITLE;
  return TRANSFER_DETAIL_MISSING_TITLE;
}

export function browserTitle(title: string): string {
  return `${title} / ${APP_NAME}`;
}
