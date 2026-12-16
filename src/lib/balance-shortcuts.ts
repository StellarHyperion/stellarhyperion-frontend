import { formatUnits } from "@hyperion/protocol";
import type { SourceAsset } from "../contracts/assets";

export interface BalanceShortcutContext {
  assetId: string;
  assetLabel: string;
  spendableUnits: bigint;
  spendableBasis: string;
  groupLabel: string;
  triggerLabel: string;
}

/**
 * Creates a shortcut context only when the balance belongs to the currently
 * selected asset. Asset IDs include issuer identity for non-native assets.
 */
export function createBalanceShortcutContext(
  asset: Pick<SourceAsset, "id" | "code" | "issuer">,
  balanceAssetId: string | null,
  spendableUnits: bigint,
): BalanceShortcutContext | null {
  if (balanceAssetId !== asset.id || spendableUnits <= 0n) return null;

  const assetLabel = asset.issuer
    ? `${asset.code} issued by ${asset.issuer}`
    : asset.code === "XLM"
      ? "native XLM"
      : asset.code;
  const spendableBasis = `${formatUnits(spendableUnits, 7)} ${asset.code}`;

  return {
    assetId: asset.id,
    assetLabel,
    spendableUnits,
    spendableBasis,
    groupLabel: `Spendable balance shortcuts for ${assetLabel}`,
    triggerLabel: `Show balance shortcuts for ${assetLabel}`,
  };
}

/** Gives each percentage control an accessible name tied to its exact basis. */
export function balanceShortcutLabel(
  context: BalanceShortcutContext,
  percentage: number,
): string {
  return percentage === 100
    ? `Use maximum spendable ${context.assetLabel} balance (${context.spendableBasis})`
    : `Use ${percentage}% of ${context.assetLabel} spendable balance (${context.spendableBasis})`;
}
