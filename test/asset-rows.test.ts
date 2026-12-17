import { describe, expect, it } from "vitest";
import { USDC, XLM, type SourceAsset } from "../src/contracts/assets";
import { assetIdentityKey, canonicalAssetRows } from "../src/lib/asset-rows";

const issuerA = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const issuerB = "GDXRQQETEZHGRJTE3U7DYGIWGGYGMM6EAS5NWGPGN2WXFXZYZ6QZIANA";

const searched = (issuer: string, code = "TST"): SourceAsset => ({
  id: `${code}:${issuer}`,
  code,
  issuer,
  verification: "horizon-search",
  trustline: "not-checked",
});

const held = (issuer: string, balance: string, code = "TST"): SourceAsset => ({
  id: `${code}:${issuer}`,
  code,
  issuer,
  verification: "wallet-trustline",
  trustline: "present",
  balance,
  available: balance,
});

describe("canonical asset rows in either arrival order", () => {
  it("annotates the same canonical rows when search finishes before wallet holdings", () => {
    const results = [searched(issuerA), searched(issuerB)];
    const beforeBalances = canonicalAssetRows(results, []);
    expect(beforeBalances.map((row) => assetIdentityKey(row.asset))).toEqual([
      `TST:${issuerA}`,
      `TST:${issuerB}`,
    ]);
    expect(beforeBalances.every((row) => row.walletAsset === null)).toBe(true);

    const balances = [held(issuerB, "20.0000000"), held(issuerA, "10.0000000")];
    const afterBalances = canonicalAssetRows(results, balances);
    expect(afterBalances.map((row) => assetIdentityKey(row.asset))).toEqual(
      beforeBalances.map((row) => assetIdentityKey(row.asset)),
    );
    expect(afterBalances.map((row) => row.walletAsset?.balance)).toEqual([
      "10.0000000",
      "20.0000000",
    ]);
  });

  it("annotates the same canonical rows when wallet holdings finish before search results", () => {
    const balances = [held(issuerB, "20.0000000"), held(issuerA, "10.0000000")];
    expect(canonicalAssetRows([], balances)).toEqual([]);

    const results = [searched(issuerA), searched(issuerB)];
    const rows = canonicalAssetRows(results, balances);
    expect(rows.map((row) => assetIdentityKey(row.asset))).toEqual([
      `TST:${issuerA}`,
      `TST:${issuerB}`,
    ]);
    expect(rows.map((row) => row.walletAsset?.id)).toEqual([`TST:${issuerA}`, `TST:${issuerB}`]);
    expect(rows.map((row) => row.walletAsset?.balance)).toEqual(["10.0000000", "20.0000000"]);
  });

  it("never duplicates a display symbol into a new identity", () => {
    const results = [searched(issuerA), searched(issuerA), searched(issuerB)];
    const rows = canonicalAssetRows(results, [held(issuerA, "1.0000000")]);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((row) => assetIdentityKey(row.asset)))).toEqual(
      new Set([`TST:${issuerA}`, `TST:${issuerB}`]),
    );
    expect(rows.find((row) => row.asset.issuer === issuerA)?.walletAsset?.balance).toBe(
      "1.0000000",
    );
    expect(rows.find((row) => row.asset.issuer === issuerB)?.walletAsset).toBeNull();
  });

  it("matches native XLM and canonical USDC by identity, not by symbol alone", () => {
    const fakeUsdc: SourceAsset = {
      id: `USDC:${issuerB}`,
      code: "USDC",
      issuer: issuerB,
      verification: "horizon-search",
      trustline: "not-checked",
    };
    const rows = canonicalAssetRows(
      [USDC, XLM, fakeUsdc],
      [
        { ...XLM, balance: "10.0000000" },
        { ...USDC, balance: "5.0000000" },
      ],
    );
    expect(rows.map((row) => assetIdentityKey(row.asset))).toEqual([
      USDC.id,
      XLM.id,
      `USDC:${issuerB}`,
    ]);
    expect(rows[0]?.walletAsset?.balance).toBe("5.0000000");
    expect(rows[1]?.walletAsset?.balance).toBe("10.0000000");
    expect(rows[2]?.walletAsset).toBeNull();
  });
});
