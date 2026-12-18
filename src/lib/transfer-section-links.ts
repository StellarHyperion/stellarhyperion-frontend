export const SOURCE_DETAILS_SECTION_ID = "source-details" as const;
export const DESTINATION_DETAILS_SECTION_ID = "destination-details" as const;

export type TransferDetailSectionId =
  typeof SOURCE_DETAILS_SECTION_ID | typeof DESTINATION_DETAILS_SECTION_ID;

const VALID_SECTION_IDS: ReadonlySet<string> = new Set([
  SOURCE_DETAILS_SECTION_ID,
  DESTINATION_DETAILS_SECTION_ID,
]);

/**
 * Parse a URL fragment into a recognized transfer detail section ID.
 * Unrecognized fragments (including transaction hashes) return null so fragments never trigger
 * additional lookups or network requests.
 */
export function parseTransferSectionFragment(hash: string): TransferDetailSectionId | null {
  const normalized = hash.replace(/^#/, "").trim();
  return VALID_SECTION_IDS.has(normalized) ? (normalized as TransferDetailSectionId) : null;
}

/** Build a shareable URL for a transfer detail section using a normal URL fragment. */
export function buildTransferSectionUrl(
  currentHref: string,
  sectionId: TransferDetailSectionId,
): string {
  const url = new URL(currentHref);
  url.hash = sectionId;
  return url.toString();
}
