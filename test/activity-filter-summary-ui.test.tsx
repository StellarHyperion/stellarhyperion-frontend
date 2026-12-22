// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "../src/api";
import type { FormattedTransfer, TransfersResponse } from "../src/api";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeTransfer(
  id: string,
  txHash: string,
  token: string,
  router?: string,
): FormattedTransfer {
  return {
    id,
    stage: "delivered",
    route: 0,
    origin: {
      chain: "stellar-testnet",
      nonce: id,
      sender: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
      token,
      symbol: "USDC",
      decimals: 7,
      grossAmount: "10000000",
      fee: "30000",
      netAmount: "9970000",
      block: "100",
      txHash,
      observedAt: "2026-12-17T12:00:00.000Z",
      router,
      revision: router ? "b".repeat(64) : undefined,
    },
    destination: {
      chain: "sepolia",
      recipient: "0x" + "a".repeat(40),
      token: "0x" + "2".repeat(40),
      symbol: "USDC",
      decimals: 6,
      amount: "997000",
      delivered: true,
      block: "200",
      txHash: "0x" + "b".repeat(64),
      deliveredAt: "2026-12-17T12:00:05.000Z",
    },
    rail: null,
    claim: null,
  };
}

const ASSET = "0x" + "1".repeat(40);
const OTHER_ASSET = "0x" + "3".repeat(40);
const ROUTER = "0x" + "4".repeat(40);

const control = vi.hoisted(() => ({
  fetchHandler: null as
    ((query: Record<string, string | undefined>) => Promise<TransfersResponse>) | null,
}));

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return {
    default: (props: {
      href: string;
      className?: string;
      onClick?: (event: MouseEvent) => void;
      children?: ReactNode;
      "aria-current"?: string;
    }) =>
      createElement(
        "a",
        {
          href: props.href,
          className: props.className,
          onClick: props.onClick,
          "aria-current": props["aria-current"],
        },
        props.children,
      ),
  };
});

vi.mock("../src/wallets", () => ({
  useStellarWallet: () => ({ address: null }),
}));

vi.mock("../src/lib/local-transfers", () => ({
  useLocalTransfers: () => null,
  parseLocalTransfers: () => [],
}));

vi.mock("../src/components/bridge/AssetPicker", async () => {
  const { createElement } = await import("react");
  return {
    CopyableAddress: (props: { value: string }) => createElement("span", null, props.value),
  };
});

vi.mock("../src/lib/visibility-poll", async () => {
  const React = await import("react");
  return {
    useVisibilityPoll: (
      task: (signal: AbortSignal) => Promise<void>,
      _activeMs: number,
      _idleMs: number,
      scope: string,
    ) => {
      const taskRef = React.useRef(task);
      React.useLayoutEffect(() => {
        taskRef.current = task;
      }, [task]);
      React.useEffect(() => {
        const controller = new AbortController();
        const timer = setTimeout(() => {
          void taskRef.current(controller.signal);
        }, 5);
        return () => {
          clearTimeout(timer);
          controller.abort();
        };
      }, [scope]);
      return false;
    },
  };
});

vi.mock("../src/api", async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    fetchTransfers: vi.fn((query: Record<string, string | undefined>) => {
      if (!control.fetchHandler) return Promise.reject(new Error("Missing mock fetchHandler"));
      return control.fetchHandler(query);
    }),
    reconcileTransfers: vi.fn(() => Promise.resolve([])),
  };
});

const { default: TransfersPage } = await import("../src/app/transfers/page");

describe("Activity filter summary (issue 339)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    window.history.replaceState(null, "", "/transfers");
    control.fetchHandler = () =>
      Promise.resolve({
        transfers: [
          makeTransfer("1", "a".repeat(64), ASSET, ROUTER),
          makeTransfer("2", "c".repeat(64), OTHER_ASSET),
        ],
        limit: 20,
        offset: 0,
        count: 2,
        hasMore: false,
      });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  async function render(): Promise<void> {
    root.render(<TransfersPage />);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
  }

  function summaryText(container: HTMLElement): string {
    const node = summary(container);
    if (!node) throw new Error("Expected an active filter summary");
    return node.textContent || "";
  }

  function summary(container: HTMLElement): HTMLElement | null {
    return container.querySelector<HTMLElement>('[data-filter-summary="active"]');
  }

  it("summarizes a search and the loaded identity filters together", async () => {
    window.history.replaceState(
      null,
      "",
      `/transfers?asset=${encodeURIComponent(ASSET)}&deployment=${encodeURIComponent(ROUTER)}`,
    );
    await render();

    const text = summaryText(container);
    expect(text).toContain("asset");
    expect(text).toContain(ASSET);
    expect(text).toContain("deployment");
    expect(text).toContain(ROUTER);
    expect(text).not.toContain("search");
  });

  it("omits URL parameters that are not filters from the summary", async () => {
    window.history.replaceState(
      null,
      "",
      "/transfers?asset=" + encodeURIComponent(ASSET) + "&utm_source=newsletter&page=3",
    );
    await render();

    const text = summaryText(container);
    expect(text).toContain(ASSET);
    expect(text).not.toContain("utm_source");
    expect(text).not.toContain("page=3");
  });

  it("removes one identity filter and keeps the other in the URL and the summary", async () => {
    window.history.replaceState(
      null,
      "",
      `/transfers?asset=${encodeURIComponent(ASSET)}&deployment=${encodeURIComponent(ROUTER)}`,
    );
    await render();

    const advanced = container.querySelector<HTMLDetailsElement>("details");
    if (!advanced) throw new Error("Expected the advanced filters details");
    act(() => {
      advanced.open = true;
      advanced.dispatchEvent(new Event("toggle"));
    });
    const removeButton = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => (button.textContent || "").trim() === "Remove asset filter",
    );
    if (!removeButton) throw new Error("Expected an asset filter removal control");
    act(() => {
      removeButton.click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    expect(window.location.search).not.toContain("asset=");
    expect(window.location.search).toContain(ROUTER);
    expect(summaryText(container)).toContain(ROUTER);
    expect(summaryText(container)).not.toContain(ASSET);
    expect(
      Array.from(container.querySelectorAll("button")).some(
        (button) => (button.textContent || "").trim() === "Remove asset filter",
      ),
    ).toBe(false);
    expect(
      Array.from(container.querySelectorAll("button")).some(
        (button) => (button.textContent || "").trim() === "Remove deployment filter",
      ),
    ).toBe(true);
  });

  it("removes only the chosen filter from the URL, summary and controls", async () => {
    const THIRD_ASSET = "0x" + "5".repeat(40);
    window.history.replaceState(
      null,
      "",
      `/transfers?asset=${encodeURIComponent(ASSET)}&deployment=${encodeURIComponent(ROUTER)}`,
    );
    control.fetchHandler = () =>
      Promise.resolve({
        transfers: [
          makeTransfer("1", "a".repeat(64), ASSET, ROUTER),
          makeTransfer("2", "c".repeat(64), OTHER_ASSET, ROUTER),
          makeTransfer("3", "d".repeat(64), THIRD_ASSET),
        ],
        limit: 20,
        offset: 0,
        count: 3,
        hasMore: false,
      });
    await render();

    const advanced = container.querySelector<HTMLDetailsElement>("details");
    if (!advanced) throw new Error("Expected the advanced filters details");
    act(() => {
      advanced.open = true;
      advanced.dispatchEvent(new Event("toggle"));
    });

    const removeControl = (label: string) => {
      const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
        (candidate) => (candidate.textContent || "").trim() === label,
      );
      if (!button) throw new Error(`Expected a ${label} control`);
      return button;
    };
    const activeRemovals = () =>
      Array.from(container.querySelectorAll("button"))
        .map((button) => (button.textContent || "").trim())
        .filter((label) => label.startsWith("Remove "))
        .join(",");
    const activeSummary = () => summaryText(container);

    // Removing the asset drops it from the URL, the summary and that control only.
    act(() => {
      removeControl("Remove asset filter").click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    let params = new URLSearchParams(window.location.search);
    expect(params.has("asset")).toBe(false);
    expect(params.get("deployment")).toBe(ROUTER);
    expect(activeSummary()).toContain(ROUTER);
    expect(activeSummary()).not.toContain(ASSET);
    expect(activeRemovals()).toBe("Remove deployment filter");

    // Removing the deployment now drops it, and with no identity left the page is unfiltered.
    act(() => {
      removeControl("Remove deployment filter").click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    params = new URLSearchParams(window.location.search);
    expect(params.has("deployment")).toBe(false);
    expect(params.has("asset")).toBe(false);
    expect(summary(container)).toBeNull();
    expect(activeRemovals()).toBe("");

    // With both identities cleared the advanced controls offer no removal.
    expect(activeRemovals()).toBe("");
    expect(summary(container)).toBeNull();
  });

  it("keeps unrelated URL parameters when removing one identity filter", async () => {
    window.history.replaceState(
      null,
      "",
      `/transfers?asset=${encodeURIComponent(ASSET)}&deployment=${encodeURIComponent(ROUTER)}&utm_source=newsletter`,
    );
    control.fetchHandler = () =>
      Promise.resolve({
        transfers: [
          makeTransfer("1", "a".repeat(64), ASSET, ROUTER),
          makeTransfer("2", "c".repeat(64), OTHER_ASSET, ROUTER),
        ],
        limit: 20,
        offset: 0,
        count: 2,
        hasMore: false,
      });
    await render();

    const advanced = container.querySelector<HTMLDetailsElement>("details");
    if (!advanced) throw new Error("Expected the advanced filters details");
    act(() => {
      advanced.open = true;
      advanced.dispatchEvent(new Event("toggle"));
    });
    const removeControl = (label: string) => {
      const button = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
        (candidate) => (candidate.textContent || "").trim() === label,
      );
      if (!button) throw new Error(`Expected a ${label} control`);
      return button;
    };

    act(() => {
      removeControl("Remove deployment filter").click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    const kept = new URLSearchParams(window.location.search);
    expect(kept.get("asset")).toBe(ASSET);
    expect(kept.has("deployment")).toBe(false);
    expect(kept.get("utm_source")).toBe("newsletter");
    expect(summaryText(container)).toContain(ASSET);
    expect(summaryText(container)).not.toContain(ROUTER);
    expect(
      Array.from(container.querySelectorAll("button")).some(
        (button) => (button.textContent || "").trim() === "Remove asset filter",
      ),
    ).toBe(true);
    expect(
      Array.from(container.querySelectorAll("button")).some(
        (button) => (button.textContent || "").trim() === "Remove deployment filter",
      ),
    ).toBe(false);
  });

  it("keeps valid filters when the URL carries unrelated parameters", async () => {
    window.history.replaceState(
      null,
      "",
      `/transfers?asset=${encodeURIComponent(ASSET)}&utm_source=newsletter&page=3`,
    );
    await render();

    expect(summaryText(container)).toContain(ASSET);
    expect(summaryText(container)).not.toContain("utm_source");
    expect(summaryText(container)).not.toContain("page=3");
    expect(new URLSearchParams(window.location.search).has("asset")).toBe(true);
  });

  it("returns the summary helper to null when no filter is active", async () => {
    await render();
    expect(summary(container)).toBeNull();
  });
});
