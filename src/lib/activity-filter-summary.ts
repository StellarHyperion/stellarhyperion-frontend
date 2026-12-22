export interface FilterSummaryInput {
  /** Query text typed into the Activity search field, trimmed and empty when absent. */
  readonly search?: string;
  /** Canonical asset identity loaded from the URL, preset or controls. */
  readonly asset?: string;
  /** Canonical deployment identity loaded from the URL, preset or controls. */
  readonly deployment?: string;
  /** Identity preset selected from the Activity filter preset navigation. */
  readonly preset?: string;
  /** Rows kept by the identity filters after any preset narrowing. */
  readonly count?: number;
  /** Verb used when no identity filter is active, such as "records" or "transfer". */
  readonly emptyNoun?: string;
}

/**
 * Summarises the effective local filters that narrowed the visible result set.
 *
 * Unknown URL parameters are ignored rather than reported, and active filters
 * include any identity values loaded from the URL or a preset, so a summary
 * matches what the list actually shows.
 */
export function summarizeActivityFilters(input: FilterSummaryInput): string | null {
  const search = input.search?.trim() ?? "";
  const asset = input.asset?.trim() ?? "";
  const deployment = input.deployment?.trim() ?? "";
  const preset = input.preset?.trim() ?? "";
  if (search === "" && asset === "" && deployment === "" && preset === "") return null;

  const parts: string[] = [];
  if (search !== "") parts.push(`search "${search}"`);
  if (asset !== "") parts.push(`asset ${asset}`);
  if (deployment !== "") parts.push(`deployment ${deployment}`);
  if (preset !== "") parts.push(`preset ${preset}`);

  const count = input.count;
  const emptyNoun = input.emptyNoun ?? "transfer";
  const scope = count === undefined ? "filtered results" : `${count} ${emptyNoun}`;
  return `Showing ${scope} with ${parts.join(", ")}.`;
}
