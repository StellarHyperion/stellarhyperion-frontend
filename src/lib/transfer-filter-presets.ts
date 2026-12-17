import { filterTransfers, type FormattedTransfer, type TransferFilters } from "../api/backend";
import { getEvidenceTimeline, hasVerifiedDestinationEvidence } from "./evidence";
import { TESTNET } from "../config/testnet";
import { validateTransferFilters } from "./transfer-filters";

export type ActivityFilterPresetKey =
  "source-confirmed" | "destination-verified" | "canonical-usdc";

export interface ActivityFilterPreset {
  readonly key: ActivityFilterPresetKey;
  readonly label: string;
  readonly description: string;
  /** Existing identity filters a preset may populate. */
  readonly filters: TransferFilters;
}

export const ACTIVITY_FILTER_PRESETS: readonly ActivityFilterPreset[] = [
  {
    key: "source-confirmed",
    label: "Source confirmed",
    description:
      "Loaded records with a confirmed source transaction hash. Destination delivery is still checked separately.",
    filters: {},
  },
  {
    key: "destination-verified",
    label: "Destination verified",
    description: "Loaded records with independently verified destination payment evidence.",
    filters: {},
  },
  {
    key: "canonical-usdc",
    label: "Canonical Stellar USDC",
    description:
      "Loaded records for the configured Stellar USDC token identity. Filtering does not verify delivery.",
    filters: { asset: TESTNET.token },
  },
];

export function findActivityFilterPreset(key: string): ActivityFilterPreset | null {
  return ACTIVITY_FILTER_PRESETS.find((preset) => preset.key === key) ?? null;
}

export function readActivityFilterPreset(search: string): {
  preset: ActivityFilterPreset | null;
  error: string | null;
} {
  const params = new URLSearchParams(search);
  const values = params.getAll("preset");
  if (values.length === 0) return { preset: null, error: null };
  if (values.length > 1)
    return {
      preset: null,
      error: "Choose one Activity filter preset at a time. Clear the preset to continue.",
    };
  const preset = findActivityFilterPreset(values[0] ?? "");
  if (!preset)
    return {
      preset: null,
      error: "This Activity filter preset is not recognized. Clear the preset to continue.",
    };
  const validated = validateTransferFilters(preset.filters);
  if (validated.error) return { preset: null, error: validated.error };
  return { preset: { ...preset, filters: validated.filters }, error: null };
}

export function buildActivityFilterPresetHref(
  preset: ActivityFilterPreset | ActivityFilterPresetKey,
  filters: TransferFilters = {},
): string {
  const definition = typeof preset === "string" ? findActivityFilterPreset(preset) : preset;
  if (!definition) return "/transfers";
  const merged = validateTransferFilters({
    ...filters,
    ...definition.filters,
  });
  if (merged.error) return "/transfers";
  const params = new URLSearchParams({ preset: definition.key });
  if (merged.filters.asset) params.set("asset", merged.filters.asset);
  if (merged.filters.deployment) params.set("deployment", merged.filters.deployment);
  return `/transfers?${params.toString()}`;
}

function matchesPreset(transfer: FormattedTransfer, key: ActivityFilterPresetKey): boolean {
  switch (key) {
    case "source-confirmed": {
      const source = getEvidenceTimeline(transfer)[0];
      return source?.status === "confirmed" && transfer.stage !== "failed";
    }
    case "destination-verified":
      return hasVerifiedDestinationEvidence(transfer);
    case "canonical-usdc":
      return true;
  }
}

/**
 * Narrows the already filtered loaded page. It never reclassifies a record, changes verification
 * state, or requests additional data.
 */
export function applyActivityFilterPreset(
  transfers: readonly FormattedTransfer[],
  preset: ActivityFilterPreset | null,
): readonly FormattedTransfer[] {
  if (!preset) return transfers;
  const validated = validateTransferFilters(preset.filters);
  if (validated.error) return [];
  const byIdentity = filterTransfers(transfers, validated.filters);
  return byIdentity.filter((transfer) => matchesPreset(transfer, preset.key));
}
