import { StrKey } from "@stellar/stellar-sdk";
import type { FormattedTransfer, TransferFilters } from "../api/backend";
import { shortenAddress, shortenTxHash } from "./format";

function canonicalIdentity(value: string, kind: "asset" | "deployment"): string | null {
  const identity = value.trim();
  if (!identity) return "";
  if (/^0x[0-9a-f]{40}$/i.test(identity)) return identity.toLowerCase();
  if (kind === "deployment" && /^[0-9a-f]{64}$/i.test(identity)) return identity.toLowerCase();
  if (StrKey.isValidContract(identity)) return identity;
  if (kind === "asset" && StrKey.isValidEd25519PublicKey(identity)) return identity;
  const issuer = identity.split(":");
  if (
    kind === "asset" &&
    issuer.length === 2 &&
    /^[A-Za-z0-9]{1,12}$/.test(issuer[0] ?? "") &&
    StrKey.isValidEd25519PublicKey(issuer[1] ?? "")
  )
    return identity;
  return null;
}

export function validateTransferFilters(input: TransferFilters): {
  filters: TransferFilters;
  error: string | null;
} {
  const asset = canonicalIdentity(input.asset ?? "", "asset");
  const deployment = canonicalIdentity(input.deployment ?? "", "deployment");
  if (asset === null)
    return {
      filters: {},
      error:
        "Enter an exact token address, Stellar contract or issuer identity. A symbol alone cannot identify an asset.",
    };
  if (deployment === null)
    return {
      filters: {},
      error: "Enter an exact router address or 64-character deployment revision hash.",
    };
  return { filters: { asset, deployment }, error: null };
}

export function readTransferFilters(search: string): {
  filters: TransferFilters;
  error: string | null;
} {
  const params = new URLSearchParams(search);
  if (params.getAll("asset").length > 1 || params.getAll("deployment").length > 1)
    return {
      filters: {},
      error:
        "Each identity filter must appear only once in the URL. Clear the filters to continue.",
    };
  // Unrelated parameters (UTM tags, page numbers, other pages' query strings) are not
  // filters: keep the identities that are valid instead of discarding the whole filter set.
  const { filters, error } = validateTransferFilters({
    asset: params.get("asset") ?? "",
    deployment: params.get("deployment") ?? "",
  });
  if (error && (params.get("asset") || params.get("deployment")))
    return { filters: {}, error };
  return { filters, error: null };
}

export function buildTransfersHref(filters: TransferFilters): string {
  const { filters: valid, error } = validateTransferFilters(filters);
  if (error) return "/transfers";
  const params = new URLSearchParams();
  if (valid.asset) params.set("asset", valid.asset);
  if (valid.deployment) params.set("deployment", valid.deployment);
  const query = params.toString();
  return query ? `/transfers?${query}` : "/transfers";
}

export function buildTransferDetailHref(txHash: string, filters: TransferFilters): string {
  const { filters: valid, error } = validateTransferFilters(filters);
  if (error) return `/transfers/${txHash}`;
  const params = new URLSearchParams();
  if (valid.asset) params.set("asset", valid.asset);
  if (valid.deployment) params.set("deployment", valid.deployment);
  const query = params.toString();
  return query ? `/transfers/${txHash}?${query}` : `/transfers/${txHash}`;
}

export function readTransfersReturnHref(search: string): string {
  const { filters, error } = readTransferFilters(search);
  if (error) return "/transfers";
  return buildTransfersHref(filters);
}

export function filterSupportError(
  transfers: readonly FormattedTransfer[],
  filters: TransferFilters,
): string | null {
  if (
    filters.deployment &&
    transfers.some((transfer) => !transfer.origin.router || !transfer.origin.revision)
  )
    return "Deployment filtering is unavailable for this page because the indexer omitted source router or revision metadata. Clear the filter or check the source proofs.";
  return null;
}

export function transferRowIdentity(transfer: FormattedTransfer): string {
  return JSON.stringify([
    transfer.origin.chain,
    transfer.origin.router ?? null,
    transfer.origin.revision ?? null,
    transfer.origin.token,
    transfer.origin.nonce,
    transfer.origin.txHash,
    transfer.id,
  ]);
}

export interface DeploymentFilterOption {
  readonly value: string;
  readonly label: string;
  readonly optionLabel: string;
  readonly router: string | null;
  readonly revision: string | null;
}

/**
 * Collect distinct deployment filter options from observed transfers.
 * Identical display labels remain distinguishable via canonical router/revision details.
 */
export function collectDeploymentOptions(
  transfers: readonly FormattedTransfer[],
): DeploymentFilterOption[] {
  const byValue = new Map<
    string,
    { label: string; router: string | null; revision: string | null; shortDetail: string }
  >();

  for (const transfer of transfers) {
    const rawRevision = transfer.origin.revision?.trim() ?? "";
    const rawRouter = transfer.origin.router?.trim() ?? "";
    const revision = rawRevision ? canonicalIdentity(rawRevision, "deployment") : null;
    const router = rawRouter ? canonicalIdentity(rawRouter, "deployment") : null;
    const value = revision ?? router;
    if (!value || byValue.has(value)) continue;

    const label = transfer.origin.chain;
    const parts: string[] = [];
    if (router) parts.push(shortenAddress(router));
    if (revision) parts.push(shortenTxHash(revision));
    const shortDetail = parts.length > 0 ? parts.join(" / ") : value;

    byValue.set(value, { label, router, revision, shortDetail });
  }

  const shortLabels = new Map<string, number>();
  for (const entry of byValue.values()) {
    const candidate = `${entry.label} (${entry.shortDetail})`;
    shortLabels.set(candidate, (shortLabels.get(candidate) ?? 0) + 1);
  }

  const options: DeploymentFilterOption[] = [];
  for (const [value, entry] of byValue.entries()) {
    const candidate = `${entry.label} (${entry.shortDetail})`;
    const collides = (shortLabels.get(candidate) ?? 0) > 1;
    const fullDetail = [entry.router, entry.revision].filter(Boolean).join(" / ") || value;
    options.push({
      value,
      label: entry.label,
      optionLabel: collides ? `${entry.label} (${fullDetail})` : candidate,
      router: entry.router,
      revision: entry.revision,
    });
  }
  return options;
}
