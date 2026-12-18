// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { SourceAsset } from "../src/contracts/assets";
import { TESTNET } from "../src/config/testnet";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ACCOUNT = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const ISSUER_TST = "GA".padEnd(56, "T");

const canonicalUsdc: SourceAsset = {
  id: `${TESTNET.usdcCode}:${TESTNET.usdcIssuer}`,
  code: TESTNET.usdcCode,
  issuer: TESTNET.usdcIssuer,
  verification: "configured",
  trustline: "not-checked",
};

const control = vi.hoisted(() => ({
  accountAssets: vi.fn<() => Promise<readonly SourceAsset[]>>(),
  quoteConversion: vi.fn<
    (asset: SourceAsset, balance: bigint) => Promise<{ pathComparison: { selectedOutput: bigint } }>
  >(),
}));

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return {
    default: (props: { href: string; children?: ReactNode }) =>
      createElement("a", { href: props.href }, props.children),
  };
});

vi.mock("../src/contracts/assets", () => ({
  USDC: canonicalUsdc,
  accountAssets: () => control.accountAssets(),
  quoteConversion: (asset: SourceAsset, balance: bigint) =>
    control.quoteConversion(asset, balance),
}));

import WalletPortfolio from "../src/components/wallet/WalletPortfolio";

function asset(
  id: string,
  code: string,
  balance: string,
  issuer: string | null,
  trustline: SourceAsset["trustline"] = "present",
): SourceAsset {
  return {
    id,
    code,
    issuer,
    balance,
    trustline,
    verification: "configured",
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("WalletPortfolio partial valuation and offline feedback", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const originalOnLine = Object.getOwnPropertyDescriptor(Navigator.prototype, "onLine");

  beforeEach(() => {
    control.accountAssets.mockReset();
    control.quoteConversion.mockReset();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    if (originalOnLine) {
      Object.defineProperty(Navigator.prototype, "onLine", originalOnLine);
    } else {
      delete (Navigator.prototype as { onLine?: boolean }).onLine;
    }
  });

  it("keeps raw balances visible with Not priced when one valuation fails across refreshes", async () => {
    control.accountAssets.mockResolvedValueOnce([
      asset(canonicalUsdc.id, TESTNET.usdcCode, "12.5", TESTNET.usdcIssuer),
      asset("native", "XLM", "20", null, "native"),
      asset(`TST:${ISSUER_TST}`, "TST", "5", ISSUER_TST),
    ]);
    control.quoteConversion.mockImplementation(async (target) => {
      if (target.id === "native") return { pathComparison: { selectedOutput: 15_000_001n } };
      throw new Error("no conversion path");
    });

    await act(async () => {
      root.render(<WalletPortfolio account={ACCOUNT} />);
    });
    await flush();

    expect(container.textContent).toContain("Priced holdings");
    expect(container.textContent).toContain("27.500001");
    expect(container.textContent).toContain("1 asset has no estimate and is excluded.");

    const tstRow = container.querySelector(`[data-asset-id="TST:${ISSUER_TST}"]`);
    expect(tstRow?.textContent).toContain("5");
    expect(tstRow?.textContent).toContain("Not priced");

    // Refresh with independently updated balance and pricing fixtures: XLM fails, TST succeeds.
    control.accountAssets.mockResolvedValueOnce([
      asset(canonicalUsdc.id, TESTNET.usdcCode, "13.5", TESTNET.usdcIssuer),
      asset("native", "XLM", "20", null, "native"),
      asset(`TST:${ISSUER_TST}`, "TST", "8", ISSUER_TST),
    ]);
    control.quoteConversion.mockImplementation(async (target) => {
      if (target.id === `TST:${ISSUER_TST}`) return { pathComparison: { selectedOutput: 4_000_000n } };
      throw new Error("quote failed");
    });

    const refreshButton = container.querySelector('button[aria-label="Refresh wallet balances"]');
    await act(async () => {
      (refreshButton as HTMLButtonElement | null)?.click();
    });
    await flush();

    expect(container.textContent).toContain("Priced holdings");
    expect(container.textContent).toContain("17.5");
    const xlmRow = container.querySelector('[data-asset-id="native"]');
    expect(xlmRow?.textContent).toContain("20");
    expect(xlmRow?.textContent).toContain("Not priced");
    const updatedTstRow = container.querySelector(`[data-asset-id="TST:${ISSUER_TST}"]`);
    expect(updatedTstRow?.textContent).toContain("8");
    expect(updatedTstRow?.textContent).toContain("4 USDC");
  });

  it("separates unavailable network from no assets, preserves retry, and avoids repeat offline announcements", async () => {
    Object.defineProperty(Navigator.prototype, "onLine", {
      configurable: true,
      get: () => false,
    });
    control.accountAssets.mockRejectedValue(new Error("offline"));

    await act(async () => {
      root.render(<WalletPortfolio account={ACCOUNT} />);
    });
    await flush();

    expect(container.textContent).toContain("Network unavailable while offline.");
    expect(container.textContent).not.toContain("No supported assets in this wallet.");

    const initialStatus = Array.from(container.querySelectorAll('[role="status"]')).map(
      (node) => node.textContent,
    );
    expect(initialStatus.some((text) => text?.includes("Network unavailable while offline."))).toBe(
      true,
    );

    const retryButton = Array.from(container.querySelectorAll("button")).find(
      (button) => button.textContent === "Retry",
    );
    expect(retryButton).toBeTruthy();

    // Retrying while still offline must not re-fire the request or re-announce the known failure.
    await act(async () => {
      retryButton?.click();
    });
    await flush();
    expect(control.accountAssets).toHaveBeenCalledTimes(1);

    // Coming back online and retrying with an empty wallet shows the distinct empty state.
    Object.defineProperty(Navigator.prototype, "onLine", {
      configurable: true,
      get: () => true,
    });
    control.accountAssets.mockResolvedValueOnce([]);
    await act(async () => {
      window.dispatchEvent(new Event("online"));
    });
    await act(async () => {
      retryButton?.click();
    });
    await flush();

    expect(container.textContent).toContain("No supported assets in this wallet.");
    expect(container.textContent).toContain("0 testnet USDC");
  });
});
