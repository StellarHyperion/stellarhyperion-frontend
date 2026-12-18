// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "../src/api";
import type { FormattedTransfer, TransfersResponse } from "../src/api";
import { groupTransfersByObservedDay, observedCalendarDayKey } from "../src/lib/activity-grouping";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

function makeTransfer(id: string, txHash: string, observedAt: string): FormattedTransfer {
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
      observedAt,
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
      deliveredAt: observedAt,
    },
    rail: null,
    claim: null,
  };
}

const control = vi.hoisted(() => ({
  pages: new Map<string, TransfersResponse>(),
  fetchCalls: [] as Record<string, string | undefined>[],
}));

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return {
    default: (props: { href: string; children?: ReactNode }) =>
      createElement("a", { href: props.href }, props.children),
  };
});

vi.mock("../src/wallets", () => ({
  useStellarWallet: () => ({ address: null }),
}));

vi.mock("../src/lib/local-transfers", () => ({
  useLocalTransfers: () => null,
  parseLocalTransfers: () => [],
}));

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
        }, 10);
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
      control.fetchCalls.push(query);
      const key = query.cursor ?? `offset:${query.offset ?? "0"}`;
      const response = control.pages.get(key);
      if (!response) return Promise.reject(new Error(`Missing mock page for ${key}`));
      return Promise.resolve(response);
    }),
    reconcileTransfers: vi.fn(() => Promise.resolve([])),
  };
});

const { default: TransfersPage } = await import("../src/app/transfers/page");

describe("Opt-in activity grouping by observed calendar day (issue 335)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    window.history.replaceState(null, "", "/transfers");
    control.pages.clear();
    control.fetchCalls = [];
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

  it("separates dates across a local midnight boundary and preserves canonical order", () => {
    const afterMidnight = new Date(2026, 11, 17, 0, 0, 30);
    const beforeMidnight = new Date(2026, 11, 16, 23, 59, 30);

    const t1 = makeTransfer("1", "1".repeat(64), afterMidnight.toISOString());
    const t2 = makeTransfer("2", "2".repeat(64), beforeMidnight.toISOString());

    expect(observedCalendarDayKey(t1.origin.observedAt)).toBe("2026-12-17");
    expect(observedCalendarDayKey(t2.origin.observedAt)).toBe("2026-12-16");

    const groups = groupTransfersByObservedDay([t1, t2]);
    expect(groups).toHaveLength(2);
    expect(groups[0]?.dayKey).toBe("2026-12-17");
    expect(groups[0]?.transfers).toEqual([t1]);
    expect(groups[1]?.dayKey).toBe("2026-12-16");
    expect(groups[1]?.transfers).toEqual([t2]);
  });

  it("groups a calendar day spanning two pages while preserving canonical order and pagination", async () => {
    const day17 = new Date(2026, 11, 17, 1, 0, 0).toISOString();
    const day16Late = new Date(2026, 11, 16, 23, 50, 0).toISOString();
    const day16Early = new Date(2026, 11, 16, 10, 0, 0).toISOString();
    const day15 = new Date(2026, 11, 15, 18, 0, 0).toISOString();

    const p1a = makeTransfer("1", "a".repeat(64), day17);
    const p1b = makeTransfer("2", "b".repeat(64), day16Late);
    const p2a = makeTransfer("3", "c".repeat(64), day16Early);
    const p2b = makeTransfer("4", "d".repeat(64), day15);

    // Combining two pages preserves canonical order and merges the spanning 2026-12-16 group.
    const combinedGroups = groupTransfersByObservedDay([p1a, p1b, p2a, p2b]);
    expect(combinedGroups.map((g) => g.dayKey)).toEqual(["2026-12-17", "2026-12-16", "2026-12-15"]);
    expect(combinedGroups[1]?.transfers).toEqual([p1b, p2a]);

    control.pages.set("offset:0", {
      transfers: [p1a, p1b],
      limit: 20,
      offset: 0,
      count: 2,
      hasMore: true,
      nextCursor: "page-2",
    });
    control.pages.set("page-2", {
      transfers: [p2a, p2b],
      limit: 20,
      offset: 20,
      count: 2,
      hasMore: false,
    });

    act(() => {
      root.render(<TransfersPage />);
    });
    for (let i = 0; i < 20; i++) {
      if (container.textContent.includes("aaaaaaaaaa...aaaaaaaa")) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }

    // Grouping is opt-in: no day group sections until enabled.
    expect(container.querySelectorAll("section[aria-label^='Transfers on ']")).toHaveLength(0);

    const toggle = container.querySelector<HTMLInputElement>('input[type="checkbox"]');
    expect(toggle).not.toBeNull();

    act(() => {
      toggle?.click();
    });

    const page1Sections = Array.from(
      container.querySelectorAll("section[aria-label^='Transfers on ']"),
    );
    expect(page1Sections).toHaveLength(2);
    expect(page1Sections[0]?.textContent).toContain("aaaaaaaaaa...aaaaaaaa");
    expect(page1Sections[1]?.textContent).toContain("bbbbbbbbbb...bbbbbbbb");

    const nextButton = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent === "Next",
    );
    expect(nextButton?.disabled).toBe(false);

    act(() => {
      nextButton?.click();
    });
    for (let i = 0; i < 20; i++) {
      if (container.textContent.includes("cccccccccc...cccccccc")) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }

    const page2Sections = Array.from(
      container.querySelectorAll("section[aria-label^='Transfers on ']"),
    );
    expect(page2Sections).toHaveLength(2);
    expect(page2Sections[0]?.textContent).toContain("cccccccccc...cccccccc");
    expect(page2Sections[1]?.textContent).toContain("dddddddddd...dddddddd");
  });
});
