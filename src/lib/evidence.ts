import { type FormattedTransfer } from "../api/backend";
import { getOptionalExplorerUrl } from "./format";

export type EvidenceStageKey = "source" | "provider" | "destination";
export type EvidenceStageStatus = "confirmed" | "candidate" | "verified" | "pending" | "unknown";

export interface EvidenceStage {
  readonly key: EvidenceStageKey;
  readonly label: string;
  readonly status: EvidenceStageStatus;
  readonly detail: string;
  readonly href?: string;
  readonly identifier?: string;
  readonly linkKind?: "verified" | "candidate";
  readonly linkLabel?: string;
  readonly observedAt?: string | null;
}

export function publicReference(reference: string | null | undefined): string | undefined {
  if (!reference || reference.length > 256) return undefined;
  try {
    const url = new URL(reference);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      url.search ||
      url.hash
    )
      return undefined;
    const paths: Record<string, RegExp> = {
      "testnet.axelarscan.io": /^\/gmp\/(?:0x)?[0-9a-f]{64}$/i,
      "sepolia.etherscan.io": /^\/tx\/0x[0-9a-f]{64}$/i,
      "sepolia.basescan.org": /^\/tx\/0x[0-9a-f]{64}$/i,
    };
    return paths[url.hostname]?.test(url.pathname) ? url.href : undefined;
  } catch {
    return undefined;
  }
}

export function publicIdentifier(value: unknown): string | null {
  return typeof value === "string" && value.length <= 66 && /^(?:0x)?[0-9a-f]{64}$/i.test(value)
    ? value
    : null;
}

export function hasVerifiedDestinationEvidence(transfer: FormattedTransfer): boolean {
  return (
    transfer.destination.delivered &&
    Boolean(transfer.destination.txHash?.trim()) &&
    transfer.proofRevision?.status !== "invalidated"
  );
}

/** Wording for a destination transaction link. Verified wording needs matching evidence. */
export function destinationTransactionLinkLabel(transfer: FormattedTransfer): string {
  return hasVerifiedDestinationEvidence(transfer)
    ? "View verified destination transaction"
    : "View candidate destination transaction (not verified)";
}

export function getEvidenceTimeline(transfer: FormattedTransfer): readonly EvidenceStage[] {
  const sourceHash = transfer.origin.txHash.trim();
  const sourceHref = getOptionalExplorerUrl(transfer.origin.chain, "tx", sourceHash);
  const providerReference = transfer.rail?.reference?.trim() ?? null;
  const providerHref = publicReference(providerReference);
  const destinationHash = transfer.destination.txHash?.trim() ?? null;
  const destinationHref = getOptionalExplorerUrl(transfer.destination.chain, "tx", destinationHash);
  const destinationVerified = hasVerifiedDestinationEvidence(transfer);

  return [
    {
      key: "source",
      label: "Source transaction",
      status: sourceHash ? "confirmed" : "unknown",
      detail: sourceHash ? "Committed on the origin chain." : "Source confirmation is unknown.",
      ...(sourceHash
        ? {
            identifier: sourceHash,
            ...(sourceHref
              ? {
                  href: sourceHref,
                  linkKind: "verified" as const,
                  linkLabel: "View confirmed source transaction",
                }
              : {}),
          }
        : {}),
      observedAt: transfer.origin.observedAt,
    },
    {
      key: "provider",
      label: "Provider candidate",
      status: providerReference ? "candidate" : "pending",
      detail: providerReference
        ? transfer.rail?.railStatus
          ? `Provider status: ${transfer.rail.railStatus}. This is not destination proof.`
          : "A provider reference exists; destination delivery is not proven by it."
        : "No provider candidate evidence has been recorded.",
      ...(providerHref
        ? {
            href: providerHref,
            linkKind: "candidate" as const,
            linkLabel: "View candidate provider reference (not verified)",
          }
        : {}),
      observedAt: transfer.rail?.attestedAt ?? null,
    },
    {
      key: "destination",
      label: "Destination payment",
      status: destinationVerified
        ? "verified"
        : destinationHash
          ? "candidate"
          : transfer.destination.delivered
            ? "unknown"
            : "pending",
      detail: destinationVerified
        ? "Independently verified on the destination chain."
        : destinationHash
          ? "A candidate destination transaction exists, but matching delivery evidence is not verified."
          : "Waiting for an independently verified destination payment.",
      ...(destinationHash
        ? {
            identifier: destinationHash,
            ...(destinationHref
              ? {
                  href: destinationHref,
                  linkKind: destinationVerified ? ("verified" as const) : ("candidate" as const),
                  linkLabel: destinationTransactionLinkLabel(transfer),
                }
              : {}),
          }
        : {}),
      observedAt: transfer.destination.deliveredAt,
    },
  ];
}

export function getEvidenceAwareStage(transfer: FormattedTransfer): string {
  const destination = getEvidenceTimeline(transfer)[2];
  if (destination?.status === "verified") return transfer.stage;
  if (transfer.stage === "failed" || transfer.stage === "parked") return transfer.stage;
  return "destination pending";
}
