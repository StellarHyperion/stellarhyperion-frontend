import type { SourceAsset } from "../contracts/assets";

export const WALLET_BRIDGE_DRAFT_EVENT = "hyperion:wallet-bridge-draft";

type BridgeableHolding = Pick<SourceAsset, "id" | "code" | "issuer" | "trustline">;

/**
 * Returns true only for holdings this deployment can represent as a bridge source.
 * Route availability, liquidity and signing still have to pass the bridge's own live checks.
 */
export function isBridgeCompatibleHolding(asset: BridgeableHolding): boolean {
  if (asset.trustline !== "native" && asset.trustline !== "present") return false;
  if (asset.id === "native") return asset.code === "XLM" && asset.issuer === null;
  const parts = asset.id.split(":");
  return (
    parts.length === 2 &&
    parts[0] === asset.code &&
    parts[1] === asset.issuer &&
    /^[A-Za-z0-9]{1,12}$/.test(asset.code) &&
    typeof asset.issuer === "string" &&
    /^G[A-Z2-7]{55}$/.test(asset.issuer)
  );
}

/**
 * Builds a minimal draft link: only the canonical source asset identity, with no amount,
 * recipient, destination, route, checkpoint, or submission intent.
 */
export function bridgeDraftHref(asset: Pick<SourceAsset, "id">): `/?${string}` {
  const params = new URLSearchParams({ s: asset.id });
  return `/?${params.toString()}`;
}

export function announceWalletBridgeDraft(asset: Pick<SourceAsset, "id">): void {
  if (typeof window === "undefined" || typeof window.dispatchEvent !== "function") return;
  window.dispatchEvent(
    new CustomEvent(WALLET_BRIDGE_DRAFT_EVENT, {
      detail: { assetId: asset.id },
    }),
  );
}
