/**
 * Public support path for claim recovery.
 *
 * The link opens the repository's documented bug report form. Only public claim numbers and the
 * network name are shown and may be included in the issue title. No file, address, recipient or
 * wallet information is ever added to the link.
 */
export const CLAIM_SUPPORT_URL =
  "https://github.com/StellarHyperion/stellarhyperion-frontend/issues/new?template=bug_report.yml";
export const CLAIM_SUPPORT_NETWORK = "Stellar Testnet";

export interface ClaimSupportContext {
  readonly claimIds: readonly string[];
  readonly network: string;
}

const MAX_CLAIM_ID = 18446744073709551615n;

/** Accept only public unsigned 64-bit claim numbers that were already verified from chain data. */
export function verifiedClaimIds(values: readonly (string | number | bigint)[]): string[] {
  const unique = new Set<string>();
  for (const value of values) {
    const text = String(value).trim();
    if (!/^\d{1,20}$/.test(text)) continue;
    const id = BigInt(text);
    if (id > MAX_CLAIM_ID) continue;
    unique.add(id.toString());
  }
  return [...unique];
}

export function claimSupportContext(
  values: readonly (string | number | bigint)[],
): ClaimSupportContext {
  return { claimIds: verifiedClaimIds(values), network: CLAIM_SUPPORT_NETWORK };
}

export function claimSupportSummary(context: ClaimSupportContext): string {
  const claim =
    context.claimIds.length === 0
      ? "no verified public claim ID yet"
      : context.claimIds.length === 1
        ? `public claim ID ${context.claimIds[0]}`
        : `public claim IDs ${context.claimIds.join(", ")}`;
  return `${claim} on ${context.network}`;
}

export function claimSupportHref(context: ClaimSupportContext): string {
  const url = new URL(CLAIM_SUPPORT_URL);
  url.searchParams.set(
    "title",
    context.claimIds.length === 0
      ? `Claim support: ${context.network}`
      : `Claim support: claim ${context.claimIds.join(", ")} on ${context.network}`,
  );
  return url.toString();
}
