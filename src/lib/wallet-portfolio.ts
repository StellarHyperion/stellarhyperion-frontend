import { parseUnits } from "@hyperion/protocol";
import type { SourceAsset } from "../contracts/assets";

const balancePattern = /^\d{1,12}(?:\.\d{1,7})?$/;
const pricedAssetLimit = 8;
const requestBatchSize = 3;

export interface PortfolioAsset {
  readonly asset: SourceAsset;
  readonly balance: bigint;
  readonly value: bigint | null;
}

export interface WalletPortfolioData {
  readonly holdings: readonly PortfolioAsset[];
  readonly valuedTotal: bigint;
  readonly unpriced: number;
  readonly refreshedAt: number;
}

export async function estimatePortfolio(
  assets: readonly SourceAsset[],
  canonicalId: string,
  estimate: (asset: SourceAsset, balance: bigint) => Promise<bigint>,
  signal: AbortSignal,
  now: () => number = Date.now,
): Promise<WalletPortfolioData> {
  const holdings: { asset: SourceAsset; balance: bigint; value: bigint | null }[] = [];
  const seen = new Set<string>();
  for (const asset of assets) {
    if (seen.has(asset.id) || !asset.balance || !balancePattern.test(asset.balance)) continue;
    const balance = parseUnits(asset.balance, 7);
    if (balance <= 0n || balance > (1n << 63n) - 1n) continue;
    seen.add(asset.id);
    holdings.push({ asset, balance, value: asset.id === canonicalId ? balance : null });
  }
  const candidates = holdings
    .filter(
      ({ asset, value }) =>
        value === null && (asset.trustline === "native" || asset.trustline === "present"),
    )
    .sort((left, right) => Number(right.asset.id === "native") - Number(left.asset.id === "native"))
    .slice(0, pricedAssetLimit);
  for (let start = 0; start < candidates.length; start += requestBatchSize) {
    signal.throwIfAborted();
    await Promise.all(
      candidates.slice(start, start + requestBatchSize).map(async (holding) => {
        try {
          const value = await estimate(holding.asset, holding.balance);
          if (value > 0n) holding.value = value;
        } catch {
          signal.throwIfAborted();
        }
      }),
    );
  }
  signal.throwIfAborted();
  holdings.sort((left, right) => {
    if (left.value !== right.value) {
      if (left.value === null) return 1;
      if (right.value === null) return -1;
      return left.value > right.value ? -1 : 1;
    }
    return (
      left.asset.code.localeCompare(right.asset.code) || left.asset.id.localeCompare(right.asset.id)
    );
  });
  return {
    holdings,
    valuedTotal: holdings.reduce((total, holding) => total + (holding.value ?? 0n), 0n),
    unpriced: holdings.filter((holding) => holding.value === null).length,
    refreshedAt: now(),
  };
}

export async function readWalletPortfolio(account: string, signal: AbortSignal) {
  const { accountAssets, USDC, quoteConversion } = await import("../contracts/assets");
  signal.throwIfAborted();
  const assets = await accountAssets(account, signal);
  return estimatePortfolio(
    assets,
    USDC.id,
    async (asset, balance) =>
      (await quoteConversion(asset, balance, signal)).pathComparison.selectedOutput,
    signal,
  );
}
