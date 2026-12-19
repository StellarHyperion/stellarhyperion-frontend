import { describe, expect, it } from "vitest";
import { canonicalTokenAddress, groupClaimsByToken } from "../src/lib/claim-review";

const TOKEN_A = "C" + "A".repeat(55);
const TOKEN_B = "C" + "B".repeat(55);

describe("claim review grouped by token identity", () => {
  it("keeps two tokens that read as the same symbol in separate groups", () => {
    const groups = groupClaimsByToken([
      { id: 1n, token: TOKEN_A, settled: false },
      { id: 2n, token: TOKEN_B, settled: true },
      { id: 3n, token: TOKEN_A, settled: true },
    ]);
    expect(groups).toEqual([
      { token: TOKEN_A, claimIds: ["1", "3"], parkedCount: 1, settledCount: 1 },
      { token: TOKEN_B, claimIds: ["2"], parkedCount: 0, settledCount: 1 },
    ]);
  });

  it("returns no groups for an empty review", () => {
    expect(groupClaimsByToken([])).toEqual([]);
  });

  it("keeps maximum length claim identifiers exact and groups address casing together", () => {
    expect(canonicalTokenAddress(` ${TOKEN_A} `)).toBe(TOKEN_A.toLowerCase());
    expect(
      groupClaimsByToken([
        { id: 18446744073709551615n, token: TOKEN_A, settled: false },
        { id: 18446744073709551614n, token: TOKEN_A.toLowerCase(), settled: false },
      ]),
    ).toEqual([
      {
        token: TOKEN_A,
        claimIds: ["18446744073709551615", "18446744073709551614"],
        parkedCount: 2,
        settledCount: 0,
      },
    ]);
  });

  it("keeps a missing token address in its own explicit group", () => {
    expect(groupClaimsByToken([{ id: 7n, token: "  ", settled: false }])).toEqual([
      { token: "", claimIds: ["7"], parkedCount: 1, settledCount: 0 },
    ]);
  });
});
