import { describe, expect, it } from "vitest";
import { Keypair } from "@stellar/stellar-sdk";
import { sortWalletAssets, USDC, XLM, type SourceAsset } from "../src/contracts/assets";

function held(code: string, available: string, issuer = Keypair.random().publicKey()): SourceAsset {
  return {
    id: `${code}:${issuer}`,
    code,
    issuer,
    verification: "wallet-trustline",
    trustline: "present",
    balance: available,
    available,
  };
}

const A = held("AAA", "10.0000000");
const B = held("BBB", "5.0000000");
const C = held("CCC", "5.0000000");
const D = held("DDD", "1.0000000");

describe("sortWalletAssets", () => {
  it("default order returns a copy without reordering", () => {
    const input = [D, B, A, C];
    const result = sortWalletAssets(input, "default");
    expect(result).toEqual([D, B, A, C]);
    // must be a copy, not the same reference
    expect(result).not.toBe(input);
  });

  it("alpha order sorts by token code case-insensitively", () => {
    const lower = held("abc", "1.0000000");
    const upper = held("ABC", "2.0000000");
    const mixed = held("BCD", "3.0000000");
    const result = sortWalletAssets([mixed, lower, upper], "alpha");
    // "abc" and "ABC" compare equal under base sensitivity; they break on id
    const abcIds = [lower.id, upper.id].sort((a, b) => a.localeCompare(b, "en"));
    expect(result.map((a) => a.id)).toEqual([...abcIds, mixed.id]);
  });

  it("alpha order breaks ties on asset id to keep a canonical identity", () => {
    // Two assets with identical codes but different issuers
    const issuerA = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
    const issuerB = "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB";
    const first = held("FOO", "50.0000000", issuerA);
    const second = held("FOO", "50.0000000", issuerB);
    // Canonical: id = "FOO:<issuer>", so issuerA < issuerB lexicographically
    const expectedFirst = first.id < second.id ? first : second;
    const expectedSecond = expectedFirst === first ? second : first;

    const forwardResult = sortWalletAssets([first, second], "alpha");
    const reversedResult = sortWalletAssets([second, first], "alpha");

    expect(forwardResult[0]?.id).toBe(expectedFirst.id);
    expect(forwardResult[1]?.id).toBe(expectedSecond.id);
    // Reversed input produces the same canonical output
    expect(reversedResult[0]?.id).toBe(expectedFirst.id);
    expect(reversedResult[1]?.id).toBe(expectedSecond.id);
  });

  it("balance order sorts by available balance descending", () => {
    const result = sortWalletAssets([B, D, A, C], "balance");
    expect(result.map((a) => a.code)).toEqual(["AAA", "BBB", "CCC", "DDD"]);
  });

  it("balance order breaks ties on asset id for a canonical result", () => {
    // B and C both have "5.0000000" available; tie must resolve by id
    const result = sortWalletAssets([C, B], "balance");
    const expectedFirst = B.id < C.id ? B : C;
    const expectedSecond = expectedFirst === B ? C : B;
    expect(result[0]?.id).toBe(expectedFirst.id);
    expect(result[1]?.id).toBe(expectedSecond.id);
  });

  it("balance order tie-breaking is input-order independent", () => {
    // Run with both orderings; the winner must be the same both times
    const forward = sortWalletAssets([B, C], "balance");
    const reversed = sortWalletAssets([C, B], "balance");
    expect(forward[0]?.id).toBe(reversed[0]?.id);
    expect(forward[1]?.id).toBe(reversed[1]?.id);
  });

  it("assets with no available field are treated as zero balance in balance sort", () => {
    const noAvailable: SourceAsset = {
      id: `ZZZ:${Keypair.random().publicKey()}`,
      code: "ZZZ",
      issuer: Keypair.random().publicKey(),
      verification: "wallet-trustline",
      trustline: "present",
      balance: "10.0000000",
      // available intentionally omitted
    };
    const withBalance = held("AAA", "1.0000000");
    const result = sortWalletAssets([noAvailable, withBalance], "balance");
    // withBalance (1.0000000) should come before noAvailable (treated as 0)
    expect(result[0]?.code).toBe("AAA");
    expect(result[1]?.code).toBe("ZZZ");
  });

  it("does not mutate the input array for any sort order", () => {
    const input = [D, B, A, C];
    const copy = [...input];
    sortWalletAssets(input, "default");
    sortWalletAssets(input, "alpha");
    sortWalletAssets(input, "balance");
    expect(input).toEqual(copy);
  });

  it("handles an empty array for all sort orders", () => {
    expect(sortWalletAssets([], "default")).toEqual([]);
    expect(sortWalletAssets([], "alpha")).toEqual([]);
    expect(sortWalletAssets([], "balance")).toEqual([]);
  });

  it("handles a single-element array for all sort orders", () => {
    expect(sortWalletAssets([A], "default")).toEqual([A]);
    expect(sortWalletAssets([A], "alpha")).toEqual([A]);
    expect(sortWalletAssets([A], "balance")).toEqual([A]);
  });

  it("exhaustive fixture: alpha sort gives stable canonical order across all input permutations", () => {
    // 4! = 24 permutations; all must yield the same result
    const assets = [D, B, A, C];
    const permutations: SourceAsset[][] = [];
    function permute(arr: SourceAsset[], start = 0) {
      if (start === arr.length) {
        permutations.push([...arr]);
        return;
      }
      for (let i = start; i < arr.length; i++) {
        arr.splice(start, 0, ...arr.splice(i, 1));
        permute(arr, start + 1);
        arr.splice(i, 0, ...arr.splice(start, 1));
      }
    }
    permute([...assets]);
    const results = permutations.map((perm) => sortWalletAssets(perm, "alpha").map((a) => a.id));
    const first = results[0];
    for (const result of results) expect(result).toEqual(first);
  });

  it("exhaustive fixture: balance sort gives stable canonical order across all input permutations", () => {
    const assets = [D, B, A, C];
    const permutations: SourceAsset[][] = [];
    function permute(arr: SourceAsset[], start = 0) {
      if (start === arr.length) {
        permutations.push([...arr]);
        return;
      }
      for (let i = start; i < arr.length; i++) {
        arr.splice(start, 0, ...arr.splice(i, 1));
        permute(arr, start + 1);
        arr.splice(i, 0, ...arr.splice(start, 1));
      }
    }
    permute([...assets]);
    const results = permutations.map((perm) => sortWalletAssets(perm, "balance").map((a) => a.id));
    const first = results[0];
    for (const result of results) expect(result).toEqual(first);
  });

  it("USDC and XLM constants pass through without being treated as wallet assets", () => {
    // sortWalletAssets operates only on whatever is passed to it; USDC/XLM pinning is the
    // caller's responsibility. Passing them here verifies no crash and correct handling.
    const result = sortWalletAssets([USDC, XLM, A], "alpha");
    // "USDC" < "XLM" alphabetically; both come before "AAA" ... actually A is "AAA" < "USDC"
    // Let's just verify the codes end up sorted
    const codes = result.map((a) => a.code);
    const sorted = [...codes].sort((a, b) => a.localeCompare(b, "en", { sensitivity: "base" }));
    expect(codes).toEqual(sorted);
  });
});
