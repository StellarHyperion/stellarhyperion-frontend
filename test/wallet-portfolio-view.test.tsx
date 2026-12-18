// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SourceAsset } from "../src/contracts/assets";
import type { WalletPortfolioData } from "../src/lib/wallet-portfolio";
import WalletPortfolio from "../src/components/wallet/WalletPortfolio";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ACCOUNT = "GA".padEnd(56, "A");

function asset(id: string, code = id): SourceAsset {
  return {
    id,
    code,
    issuer: null,
    balance: "10",
    trustline: "present",
    verification: "configured",
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const control = vi.hoisted(() => ({
  readWalletPortfolio: vi.fn<(account: string, signal: AbortSignal) => Promise<WalletPortfolioData>>(),
}));

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return {
    default: (props: { href: string; children?: ReactNode }) =>
      createElement("a", { href: props.href }, props.children),
  };
});

vi.mock("../src/lib/wallet-portfolio", () => ({
  readWalletPortfolio: (account: string, signal: AbortSignal) =>
    control.readWalletPortfolio(account, signal),
}));

vi.mock("../src/lib/wallet-balance-visibility", () => ({
  useBalancesHidden: () => [false, () => {}] as const,
}));

vi.mock("../src/lib/wallet-bridge-link", () => ({
  announceWalletBridgeDraft: () => {},
  bridgeDraftHref: () => "/bridge",
  isBridgeCompatibleHolding: () => false,
}));

describe("WalletPortfolio valuation and refresh states", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    control.readWalletPortfolio.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
  });

  it("explains testnet USDC valuation and distinguishes known totals from claims or guaranteed payouts", async () => {
    control.readWalletPortfolio.mockResolvedValueOnce({
      holdings: [{ asset: asset("USDC"), balance: 100_000_000n, value: 100_000_000n }],
      valuedTotal: 100_000_000n,
      unpriced: 0,
      refreshedAt: Date.UTC(2026, 11, 17, 10, 15, 0),
    });

    await act(async () => {
      root.render(<WalletPortfolio account={ACCOUNT} />);
    });

    const text = container.textContent ?? "";
    expect(text).toContain("Estimated total");
    expect(text).toContain("testnet USDC");
    expect(text).toContain("not a claim or guaranteed payout");
    expect(text).toContain("Stellar Testnet quotes");
  });

  it("explains unavailable testnet USDC valuation when no holdings are priced", async () => {
    control.readWalletPortfolio.mockResolvedValueOnce({
      holdings: [{ asset: asset("TOK"), balance: 50_000_000n, value: null }],
      valuedTotal: 0n,
      unpriced: 1,
      refreshedAt: Date.UTC(2026, 11, 17, 10, 16, 0),
    });

    await act(async () => {
      root.render(<WalletPortfolio account={ACCOUNT} />);
    });

    const text = container.textContent ?? "";
    expect(text).toContain("Unavailable");
    expect(text).toContain("Testnet USDC valuation is unavailable");
    expect(text).toContain("not a claim or guaranteed payout");
  });

  it("handles first load failure and subsequent retry", async () => {
    const first = deferred<WalletPortfolioData>();
    control.readWalletPortfolio.mockReturnValueOnce(first.promise);

    await act(async () => {
      root.render(<WalletPortfolio account={ACCOUNT} />);
    });

    expect(container.textContent).toContain("Loading balances");
    expect(container.querySelector("time")).toBeNull();

    await act(async () => {
      first.reject(new Error("RPC down"));
    });

    expect(container.textContent).toContain("Balances couldn’t be loaded. Refresh to try again.");
    expect(container.querySelector("time")).toBeNull();

    const retryTime = Date.UTC(2026, 11, 17, 10, 20, 30);
    control.readWalletPortfolio.mockResolvedValueOnce({
      holdings: [{ asset: asset("USDC"), balance: 20_000_000n, value: 20_000_000n }],
      valuedTotal: 20_000_000n,
      unpriced: 0,
      refreshedAt: retryTime,
    });

    const refreshButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Refresh wallet balances"]',
    );
    expect(refreshButton).not.toBeNull();

    await act(async () => {
      refreshButton!.click();
    });

    const timeEl = container.querySelector("time");
    expect(timeEl).not.toBeNull();
    expect(timeEl?.getAttribute("dateTime")).toBe(new Date(retryTime).toISOString());
    expect(container.textContent).toContain("Last refreshed");
  });

  it("keeps the last-known snapshot and timestamp unchanged after a failed refresh", async () => {
    const initialTime = Date.UTC(2026, 11, 17, 10, 0, 0);
    control.readWalletPortfolio.mockResolvedValueOnce({
      holdings: [{ asset: asset("USDC"), balance: 42_000_000n, value: 42_000_000n }],
      valuedTotal: 42_000_000n,
      unpriced: 0,
      refreshedAt: initialTime,
    });

    await act(async () => {
      root.render(<WalletPortfolio account={ACCOUNT} />);
    });

    const initialIso = new Date(initialTime).toISOString();
    expect(container.querySelector("time")?.getAttribute("dateTime")).toBe(initialIso);
    expect(container.textContent).toContain("4.2");

    const failedRefresh = deferred<WalletPortfolioData>();
    control.readWalletPortfolio.mockReturnValueOnce(failedRefresh.promise);

    const refreshButton = container.querySelector<HTMLButtonElement>(
      'button[aria-label="Refresh wallet balances"]',
    );
    await act(async () => {
      refreshButton!.click();
    });

    expect(container.textContent).toContain("Refreshing balances");
    expect(container.querySelector("time")?.getAttribute("dateTime")).toBe(initialIso);

    await act(async () => {
      failedRefresh.reject(new Error("Network error"));
    });

    expect(container.textContent).toContain("Refresh failed. Showing last known balances.");
    expect(container.textContent).toContain("4.2");
    expect(container.querySelector("time")?.getAttribute("dateTime")).toBe(initialIso);
  });
});
