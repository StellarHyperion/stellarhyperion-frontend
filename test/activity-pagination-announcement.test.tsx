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

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason?: unknown) => void = () => undefined;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeTransfer(id: string, txHash: string): FormattedTransfer {
  return {
    id,
    stage: "delivered",
    route: 0,
    origin: {
      chain: "stellar-testnet",
      nonce: id,
      sender: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
      token: "0x" + "1".repeat(40),
      symbol: "USDC",
      decimals: 7,
      grossAmount: "10000000",
      fee: "30000",
      netAmount: "9970000",
      block: "100",
      txHash,
      observedAt: "2026-12-17T12:00:00.000Z",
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

/** Two pages of two transfers each, so an append adds exactly two rows. */
const firstPage: TransfersResponse = {
  transfers: [makeTransfer("1", "a".repeat(64)), makeTransfer("2", "b".repeat(64))],
  limit: 20,
  offset: 0,
  count: 2,
  hasMore: true,
  nextCursor: "cursor-2",
};

const secondPage: TransfersResponse = {
  transfers: [makeTransfer("3", "c".repeat(64)), makeTransfer("4", "d".repeat(64))],
  limit: 20,
  offset: 20,
  count: 2,
  hasMore: false,
};

describe("Activity pagination announcement and focus (issue 340)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    window.history.replaceState(null, "", "/transfers");
    control.fetchHandler = () => Promise.resolve(firstPage);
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

  function flush(): Promise<void> {
    return act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }

  async function render(): Promise<void> {
    act(() => {
      root.render(<TransfersPage />);
    });
    await flush();
  }

  function button(label: string): HTMLButtonElement {
    const found = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
      (candidate) => (candidate.textContent || "").trim() === label,
    );
    if (!found) throw new Error(`Expected a ${label} button`);
    return found;
  }

  function liveRegion(): HTMLElement | null {
    return container.querySelector<HTMLElement>('[aria-live="polite"]');
  }

  it("keeps focus on Next and announces the number of transfers added", async () => {
    await render();
    expect(button("Next").disabled).toBe(false);

    act(() => {
      button("Next").focus();
      button("Next").click();
    });

    // Let the second page request start and finish.
    const second = createDeferred<TransfersResponse>();
    control.fetchHandler = () => second.promise;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    await act(async () => {
      second.resolve({ ...secondPage });
      await second.promise;
    });

    // Focus stays on the paging control instead of dropping to the top of the page.
    expect(document.activeElement).toBe(button("Next"));
    expect(liveRegion()?.textContent).toBe("2 transfers shown");
  });

  it("announces an empty final page without claiming a transfer was added", async () => {
    await render();
    control.fetchHandler = () =>
      Promise.resolve({
        transfers: [],
        limit: 20,
        offset: 20,
        count: 0,
        hasMore: false,
      });

    act(() => {
      button("Next").click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(liveRegion()?.textContent).toBe("No more transfers to load");
    expect(liveRegion()?.textContent).not.toMatch(/transfers added/);
  });

  it("announces a failed request without a transfer total", async () => {
    await render();
    control.fetchHandler = () => Promise.reject(new Error("indexer unavailable"));

    act(() => {
      button("Next").click();
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(liveRegion()?.textContent).toContain("Could not load the next page");
    expect(liveRegion()?.textContent).not.toMatch(/transfers added/);
  });
});
