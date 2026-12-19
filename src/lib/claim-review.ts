/**
 * Read-only grouping for reviewed claim records.
 *
 * A claim is identified by its token contract address, not by the symbol or unit a record happens
 * to display. Two tokens that read as the same symbol therefore stay in separate groups, and a
 * group never implies an aggregate liability or a withdrawable total.
 */

export interface ClaimReviewRecord {
  readonly id: bigint;
  readonly token: string;
  readonly settled: boolean;
}

export interface ClaimTokenGroup {
  /** The first observed spelling of the token address, used for display. */
  readonly token: string;
  readonly claimIds: readonly string[];
  readonly parkedCount: number;
  readonly settledCount: number;
}

export function canonicalTokenAddress(token: string): string {
  return token.trim().toLowerCase();
}

export function groupClaimsByToken(claims: readonly ClaimReviewRecord[]): ClaimTokenGroup[] {
  const groups = new Map<
    string,
    { token: string; claimIds: string[]; parkedCount: number; settledCount: number }
  >();
  for (const claim of claims) {
    const key = canonicalTokenAddress(claim.token);
    let group = groups.get(key);
    if (!group) {
      group = { token: claim.token.trim(), claimIds: [], parkedCount: 0, settledCount: 0 };
      groups.set(key, group);
    }
    group.claimIds.push(claim.id.toString());
    if (claim.settled) group.settledCount += 1;
    else group.parkedCount += 1;
  }
  return [...groups.values()].map((group) => ({ ...group, claimIds: [...group.claimIds] }));
}
