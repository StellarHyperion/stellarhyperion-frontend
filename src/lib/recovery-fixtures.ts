import { STELLAR_DEPLOYMENT } from "../config/testnet";
import { exportCheckpoint, type TransferCheckpoint } from "../contracts/checkpoint";
import type { TransactionResult } from "../contracts/stellar";
import type { RecoveryAudit } from "./checkpoint-reconciliation";

export interface RecoveryFixtureCase {
  readonly id: string;
  readonly category: "pending" | "unknown" | "finalized";
  readonly label: string;
  readonly summary: string;
  readonly checkpoint: TransferCheckpoint;
  readonly observedSourceStatus: TransactionResult["status"] | null;
  readonly audit: RecoveryAudit;
}

const SYNTHETIC_ACCOUNT = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const SYNTHETIC_RECIPIENT = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
const FIXED_CHECKED_AT = "2026-12-16T12:00:00.000Z";

function syntheticCheckpoint(
  txHash: string,
  stage: TransferCheckpoint["stage"],
): TransferCheckpoint {
  return {
    schemaVersion: 1,
    revision: 1,
    router: STELLAR_DEPLOYMENT.router,
    chain: STELLAR_DEPLOYMENT.chain,
    deploymentCommit: STELLAR_DEPLOYMENT.commit,
    token: STELLAR_DEPLOYMENT.usdcToken,
    account: SYNTHETIC_ACCOUNT,
    recipient: SYNTHETIC_RECIPIENT,
    destination: "sepolia",
    route: 1,
    bridgeAmount: "10000000",
    stage,
    txHash,
  };
}

const pendingCheckpoint = syntheticCheckpoint("1".repeat(64), "bridge");
const unknownCheckpoint = syntheticCheckpoint("2".repeat(64), "bridge");
const finalizedConfirmedCheckpoint = syntheticCheckpoint("3".repeat(64), "bridge");
const finalizedFailedCheckpoint = syntheticCheckpoint("4".repeat(64), "conversion");

/**
 * Checked-in synthetic recovery fixtures for offline contributor support.
 * Never imports or reads user checkpoint files.
 */
export const SYNTHETIC_RECOVERY_FIXTURES: readonly RecoveryFixtureCase[] = [
  {
    id: "pending-bridge",
    category: "pending",
    label: "Pending bridge source",
    summary: "Synthetic source transaction awaiting Stellar confirmation.",
    checkpoint: pendingCheckpoint,
    observedSourceStatus: "pending",
    audit: {
      auditVersion: 1,
      checkedAt: FIXED_CHECKED_AT,
      comparison: "same",
      unresolved: true,
      records: [
        {
          metadata: exportCheckpoint(pendingCheckpoint),
          status: "unknown",
          source: "rpc",
        },
      ],
    },
  },
  {
    id: "unknown-source",
    category: "unknown",
    label: "Unknown source broadcast",
    summary: "Synthetic signed hash not yet confirmed or rejected by RPC or Horizon.",
    checkpoint: unknownCheckpoint,
    observedSourceStatus: null,
    audit: {
      auditVersion: 1,
      checkedAt: FIXED_CHECKED_AT,
      comparison: "same",
      unresolved: true,
      records: [
        {
          metadata: exportCheckpoint(unknownCheckpoint),
          status: "unknown",
          source: "unknown",
        },
      ],
    },
  },
  {
    id: "finalized-confirmed",
    category: "finalized",
    label: "Finalized bridge source (confirmed)",
    summary: "Synthetic source transaction confirmed via Stellar RPC.",
    checkpoint: finalizedConfirmedCheckpoint,
    observedSourceStatus: "confirmed",
    audit: {
      auditVersion: 1,
      checkedAt: FIXED_CHECKED_AT,
      comparison: "same",
      unresolved: false,
      records: [
        {
          metadata: exportCheckpoint(finalizedConfirmedCheckpoint),
          status: "confirmed",
          source: "rpc",
        },
      ],
    },
  },
  {
    id: "finalized-failed",
    category: "finalized",
    label: "Finalized conversion source (failed)",
    summary: "Synthetic conversion transaction that failed on Stellar.",
    checkpoint: finalizedFailedCheckpoint,
    observedSourceStatus: "failed",
    audit: {
      auditVersion: 1,
      checkedAt: FIXED_CHECKED_AT,
      comparison: "same",
      unresolved: false,
      records: [
        {
          metadata: exportCheckpoint(finalizedFailedCheckpoint),
          status: "failed",
          source: "horizon",
        },
      ],
    },
  },
];
