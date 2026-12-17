import { describe, expect, it, vi } from "vitest";
import type { SourceAsset } from "../src/contracts/assets";
import { estimatePortfolio } from "../src/lib/wallet-portfolio";

function holding(id: string, balance: string, trustline: SourceAsset["trustline"] = "present") {
  return {
    id,
    code: id,
    issuer: null,
    balance,
    trustline,
    verification: "configured",
  } satisfies SourceAsset;
}

describe("testnet wallet portfolio", () => {
  it("totals canonical USDC and validated quotes exactly, excluding unpriced assets", async () => {
    const estimate = vi.fn((asset: SourceAsset) => {
      if (asset.id !== "native") return Promise.reject(new Error("no route"));
      return Promise.resolve(15_000_001n);
    });
    const data = await estimatePortfolio(
      [
        holding("USDC", "2.0000001"),
        holding("native", "20", "native"),
        holding("other-USDC", "5"),
        holding("locked", "4", "frozen"),
        holding("empty", "0"),
      ],
      "USDC",
      estimate,
      new AbortController().signal,
      () => 1_700_000_000_000,
    );
    expect(data.valuedTotal).toBe(35_000_002n);
    expect(data.unpriced).toBe(2);
    expect(data.refreshedAt).toBe(1_700_000_000_000);
    expect(data.holdings.map(({ asset }) => asset.id)).toEqual([
      "USDC",
      "native",
      "locked",
      "other-USDC",
    ]);
    expect(estimate).toHaveBeenCalledTimes(2);
  });

  it("limits pricing requests without hiding the unpriced balances", async () => {
    const estimate = vi.fn(() => Promise.resolve(1n));
    const assets = Array.from({ length: 11 }, (_, index) => holding(`token-${index}`, "3"));
    const data = await estimatePortfolio(assets, "USDC", estimate, new AbortController().signal);
    expect(estimate).toHaveBeenCalledTimes(8);
    expect(data.holdings).toHaveLength(11);
    expect(data.unpriced).toBe(3);
  });

  it("stops fetching when the account changes or the sidebar closes", async () => {
    const controller = new AbortController();
    controller.abort();
    const estimate = vi.fn(() => Promise.resolve(1n));
    await expect(
      estimatePortfolio([holding("native", "20", "native")], "USDC", estimate, controller.signal),
    ).rejects.toThrow();
    expect(estimate).not.toHaveBeenCalled();
  });
});
