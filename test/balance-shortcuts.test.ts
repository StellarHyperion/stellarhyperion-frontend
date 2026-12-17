import { describe, expect, it } from "vitest";
import { balanceShortcutLabel, createBalanceShortcutContext } from "../src/lib/balance-shortcuts";

const firstAsset = {
  id: "USD:GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  code: "USD",
  issuer: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
};
const secondAsset = {
  id: "USD:GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
  code: "USD",
  issuer: "GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB",
};

describe("balance shortcut context", () => {
  it("does not reuse the previous asset balance while a newly selected asset is loading", () => {
    const staleBalance = createBalanceShortcutContext(secondAsset, firstAsset.id, 9_000_000n);
    const loadingBalance = createBalanceShortcutContext(secondAsset, null, 0n);

    expect(staleBalance).toBeNull();
    expect(loadingBalance).toBeNull();
  });

  it("binds shortcut descriptions and values to the selected issuer and spendable basis", () => {
    const context = createBalanceShortcutContext(secondAsset, secondAsset.id, 2_500_000n);

    expect(context).not.toBeNull();
    if (context === null) throw new Error("Expected a balance shortcut context");
    expect(context.assetId).toBe(secondAsset.id);
    expect(context.spendableUnits).toBe(2_500_000n);
    expect(context.groupLabel).toContain(secondAsset.issuer);
    expect(context.triggerLabel).toContain(secondAsset.issuer);
    expect(balanceShortcutLabel(context, 25)).toBe(
      `Use 25% of USD issued by ${secondAsset.issuer} spendable balance (0.25 USD)`,
    );
    expect(balanceShortcutLabel(context, 100)).toBe(
      `Use maximum spendable USD issued by ${secondAsset.issuer} balance (0.25 USD)`,
    );
  });

  it("keeps same-code assets distinct when their issuers differ", () => {
    const first = createBalanceShortcutContext(firstAsset, firstAsset.id, 1_000_000n);
    const second = createBalanceShortcutContext(secondAsset, secondAsset.id, 1_000_000n);

    expect(first?.assetLabel).not.toBe(second?.assetLabel);
    expect(first?.assetId).not.toBe(second?.assetId);
  });
});
