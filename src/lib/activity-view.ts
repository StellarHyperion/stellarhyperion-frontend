export type ActivityView =
  | { readonly kind: "invalid-filters"; readonly message: string }
  | {
      readonly kind: "unavailable";
      readonly message: string;
      readonly action: string;
    }
  | { readonly kind: "loading"; readonly message: string }
  | {
      readonly kind: "filtered-empty";
      readonly message: string;
      readonly action: string;
    }
  | { readonly kind: "unfiltered-empty"; readonly message: string; readonly action: null }
  | { readonly kind: "content" };

export interface ActivityViewInput {
  readonly pending: boolean;
  readonly error: string | null;
  readonly filterError: string | null;
  readonly count: number;
  readonly filtersActive: boolean;
}

/** Separates an empty indexer dataset, filters that match nothing and an unavailable indexer. */
export function resolveActivityView(input: ActivityViewInput): ActivityView {
  if (input.filterError) return { kind: "invalid-filters", message: input.filterError };
  if (input.error)
    return {
      kind: "unavailable",
      message: input.error,
      action: "Retry history lookup",
    };
  if (input.count > 0) return { kind: "content" };
  if (input.pending) return { kind: "loading", message: "Loading indexed transfers..." };
  if (input.filtersActive)
    return {
      kind: "filtered-empty",
      message:
        "No transfers on this loaded page match your search or filters. Later pages and incomplete history may contain more records.",
      action: "Clear filters",
    };
  return {
    kind: "unfiltered-empty",
    message: "No transfers yet. Indexed activity will appear here after a transfer is recorded.",
    action: null,
  };
}
