import type { SourceAsset } from "../contracts/assets";

export interface CanonicalAssetRow {
  readonly asset: SourceAsset;
  readonly walletAsset: SourceAsset | null;
}

/**
 * Canonical asset identity from code and issuer. A display symbol alone is never an identity.
 */
export function assetIdentityKey(asset: Pick<SourceAsset, "id" | "code" | "issuer">): string {
  return asset.issuer ? `${asset.code}:${asset.issuer}` : asset.id;
}

/**
 * Build picker rows from asset results and wallet holdings in either arrival order.
 *
 * Rows keep the order of the asset results. Duplicate records for one canonical identity collapse
 * into one row, same-symbol assets with different issuers stay separate rows, and each row carries
 * the wallet holding that matches its own canonical identity.
 */
export function canonicalAssetRows(
  assets: readonly SourceAsset[],
  balances: readonly SourceAsset[],
): readonly CanonicalAssetRow[] {
  const balancesByIdentity = new Map<string, SourceAsset>();
  for (const balance of balances) balancesByIdentity.set(assetIdentityKey(balance), balance);
  const seen = new Set<string>();
  const rows: CanonicalAssetRow[] = [];
  for (const asset of assets) {
    const identity = assetIdentityKey(asset);
    if (seen.has(identity)) continue;
    seen.add(identity);
    rows.push({ asset, walletAsset: balancesByIdentity.get(identity) ?? null });
  }
  return rows;
}
