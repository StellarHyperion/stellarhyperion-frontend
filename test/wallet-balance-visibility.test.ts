import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BALANCE_VISIBILITY_KEY,
  parseBalancesHidden,
  readBalancesHidden,
  writeBalancesHidden,
} from "../src/lib/wallet-balance-visibility";

const state = new Map<string, string>();
const storage = {
  getItem: vi.fn((key: string) => state.get(key) ?? null),
  setItem: vi.fn((key: string, value: string) => state.set(key, value)),
};

beforeEach(() => {
  state.clear();
  storage.getItem.mockReset().mockImplementation((key) => state.get(key) ?? null);
  storage.setItem.mockReset().mockImplementation((key, value) => state.set(key, value));
  vi.stubGlobal("localStorage", storage);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Wallet balance visibility preference", () => {
  it("defaults to visible and parses only an explicit hidden value", () => {
    expect(readBalancesHidden()).toBe(false);
    expect(parseBalancesHidden(null)).toBe(false);
    expect(parseBalancesHidden("false")).toBe(false);
    expect(parseBalancesHidden("true")).toBe(true);
  });

  it("stores the local preference without touching wallet asset data", () => {
    state.set("hyperion.stellar.viewedAddress", "GACCOUNT");
    expect(writeBalancesHidden(true)).toBe(true);
    expect(state.get(BALANCE_VISIBILITY_KEY)).toBe("true");
    expect(readBalancesHidden()).toBe(true);
    expect(state.get("hyperion.stellar.viewedAddress")).toBe("GACCOUNT");
    expect(writeBalancesHidden(false)).toBe(true);
    expect(readBalancesHidden()).toBe(false);
  });

  it("keeps working when local storage is unavailable", () => {
    storage.setItem.mockImplementation(() => {
      throw new Error("storage is disabled");
    });
    storage.getItem.mockImplementation(() => {
      throw new Error("storage is disabled");
    });
    expect(writeBalancesHidden(true)).toBe(false);
    expect(readBalancesHidden()).toBe(false);
  });

  it("scopes masking to the wallet portfolio without hiding review or validation amounts", () => {
    const portfolio = readFileSync(
      join(__dirname, "../src/components/wallet/WalletPortfolio.tsx"),
      "utf8",
    );
    const bridge = readFileSync(join(__dirname, "../src/components/bridge/Bridge.tsx"), "utf8");
    expect(portfolio).toContain("useBalancesHidden");
    expect(portfolio).toContain("aria-pressed={hidden}");
    expect(portfolio).toContain("data-asset-id={asset.id}");
    expect(portfolio).toContain("formatUnits(data.valuedTotal, 7)");
    expect(bridge).not.toContain("useBalancesHidden");
    expect(bridge).not.toContain("data-balances-hidden");
  });
});
