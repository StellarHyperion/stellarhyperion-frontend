import type { TransferCheckpoint } from "../contracts/checkpoint";
import { STELLAR_DEPLOYMENT } from "../config/testnet";
import { buildTransferDetailHref, validateTransferFilters } from "./transfer-filters";

export type RecoveryActivityIdentity = Pick<
  TransferCheckpoint,
  "txHash" | "chain" | "token" | "router"
>;

/**
 * Builds the read-only Activity detail route for a recovery record.
 *
 * The route is available only when the record carries a canonical lowercase source hash and
 * a source chain identity this Activity view can show. Historical or partially imported
 * records without that identity stay read-only and have no link.
 */
export function recoveryActivityHref(checkpoint: RecoveryActivityIdentity): string | null {
  if (!/^[0-9a-f]{64}$/.test(checkpoint.txHash)) return null;
  if (checkpoint.chain !== undefined && checkpoint.chain !== STELLAR_DEPLOYMENT.chain) return null;
  const validated = validateTransferFilters({
    ...(checkpoint.token ? { asset: checkpoint.token } : {}),
    deployment: checkpoint.router,
  });
  if (validated.error) return null;
  return buildTransferDetailHref(checkpoint.txHash, validated.filters);
}
