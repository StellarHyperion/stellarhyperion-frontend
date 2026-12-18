import type { FormattedTransfer } from "../api/backend";
import type { TransactionResult } from "../contracts/stellar";
import { hasVerifiedDestinationEvidence } from "./evidence";

export type DeliveryProofState = "unresolved" | "delivered" | "failed";

export type ProofLegStatusKind =
  | "failed"
  | "verified"
  | "missing-source"
  | "destination-awaiting-verification"
  | "missing-destination-record";

export interface ProofLegStatus {
  readonly kind: ProofLegStatusKind;
  readonly label: string;
  readonly detail: string;
}

export function deliveryProofState(
  record: FormattedTransfer | null,
  origin: TransactionResult | null,
): DeliveryProofState {
  if (record?.stage === "failed" || origin?.status === "failed") return "failed";
  if (
    record?.stage === "delivered" &&
    record.destination.delivered &&
    !!record.destination.txHash &&
    !!record.destination.amount &&
    record.destination.decimals !== null &&
    record.destination.decimals !== undefined &&
    record.proofRevision?.status !== "invalidated"
  )
    return "delivered";
  return "unresolved";
}

export function describeProofLegStatus(
  record: FormattedTransfer | null,
  origin: TransactionResult | null,
): ProofLegStatus {
  const proofState = deliveryProofState(record, origin);
  if (proofState === "failed") {
    return {
      kind: "failed",
      label: "Transfer failed",
      detail:
        origin?.status === "failed"
          ? "Source transaction failed on Stellar. No destination delivery proof is expected."
          : "Transfer failed. No destination delivery proof is expected.",
    };
  }

  if (proofState === "delivered") {
    return {
      kind: "verified",
      label: "Source and destination proofs verified",
      detail: "Source transaction and matching destination payment proof are both verified.",
    };
  }

  const hasSourceEvidence = origin?.status === "confirmed" || Boolean(record?.origin.txHash.trim());
  if (!hasSourceEvidence) {
    return {
      kind: "missing-source",
      label: "Missing source proof",
      detail:
        "No confirmed source transaction proof is available yet. Destination delivery cannot be verified without confirmed source evidence.",
    };
  }

  if (!record) {
    return {
      kind: "missing-destination-record",
      label: "Missing destination record",
      detail:
        "Source transaction is confirmed on Stellar, but no indexed transfer or destination record has been recorded yet.",
    };
  }

  const hasDiscoveredDestination =
    Boolean(record.destination.txHash?.trim()) ||
    Boolean(record.proofRevision?.replacementTxHash?.trim()) ||
    record.destination.delivered ||
    hasVerifiedDestinationEvidence(record);

  if (hasDiscoveredDestination) {
    if (record.proofRevision?.status === "invalidated") {
      return {
        kind: "destination-awaiting-verification",
        label: "Destination proof awaiting re-verification",
        detail:
          "A destination transaction was previously discovered, but its proof was invalidated and awaits replacement verification.",
      };
    }
    return {
      kind: "destination-awaiting-verification",
      label: "Destination discovered, awaiting verification",
      detail:
        "A destination transaction has been discovered, but matching delivery proof is still awaiting verification.",
    };
  }

  const hasProviderReference = Boolean(record.rail?.reference?.trim());
  return {
    kind: "missing-destination-record",
    label: "Missing destination record",
    detail: hasProviderReference
      ? "Source transaction is confirmed and a provider candidate reference exists, but no destination transaction record has been indexed yet."
      : "Source transaction is confirmed, but no destination transaction record has been indexed yet.",
  };
}
