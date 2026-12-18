// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "../src/api";
import type { FormattedTransfer, TransfersResponse } from "../src/api";
import { groupTransfersByObservedDay, observedCalendarDayKey } from "../src/lib/activity-grouping";
import { formatActivityTimestamp, summarizeActivityTimeWindow } from "../src/lib/activity-time";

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

describe("Activity timestamp display mode (issue 342)", () => {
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

  it("formats local and UTC display strings from the same source instant without reordering", () => {
    const instantA = "2026-12-17T23:30:00.000Z";
    const instantB = "2026-12-17T00:15:00.000Z";

    expect(formatActivityTimestamp(instantA, "utc")).toBe("2026-12-17 23:30:00 UTC");
    expect(formatActivityTimestamp(instantA, "local")).toBe(new Date(instantA).toLocaleString());
    expect(observedCalendarDayKey(instantA, "utc")).toBe("2026-12-17");

    const tA = makeTransfer("1", "a".repeat(64), instantA);
    const tB = makeTransfer("2", "b".repeat(64), instantB);
    const input = [tA, tB];

    const summaryUtc = summarizeActivityTimeWindow(input, "utc");
    expect(summaryUtc).toBe("2026-12-17 00:15:00 UTC to 2026-12-17 23:30:00 UTC");

    const summaryLocal = summarizeActivityTimeWindow(input, "local");
    expect(summaryLocal).toBe(
      `${new Date(instantB).toLocaleString()} to ${new Date(instantA).toLocaleString()}`,
    );

    // Input order is never mutated or re-sorted.
    expect(input.map((t) => t.id)).toEqual(["1", "2"]);
    const utcGroups = groupTransfersByObservedDay(input, "utc");
    expect(utcGroups).toHaveLength(1);
    expect(utcGroups[0]?.label).toContain("(UTC)");
    expect(utcGroups[0]?.transfers.map((t) => t.id)).toEqual(["1", "2"]);
  });

  it("applies local and UTC mode consistently to list rows, day headings, and filter summaries without changing sorting or API cursors", async () => {
    const t1 = makeTransfer("1", "1".repeat(64), "2026-12-17T23:45:00.000Z");
    const t2 = makeTransfer("2", "2".repeat(64), "2026-12-17T10:15:00.000Z");
    const t3 = makeTransfer("3", "3".repeat(64), "2026-12-16T05:00:00.000Z");

    control.pages.set("offset:0", {
      transfers: [t1, t2],
      limit: 20,
      offset: 0,
      count: 2,
      hasMore: true,
      nextCursor: "cursor-page-2",
    });
    control.pages.set("cursor-page-2", {
      transfers: [t3],
      limit: 20,
      offset: 20,
      count: 1,
      hasMore: false,
    });

    act(() => {
      root.render(<TransfersPage />);
    });

    for (let i = 0; i < 20; i++) {
      if (container.querySelectorAll('article a[href^="/transfers/"]').length === 2) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }

    const callsBeforeToggle = control.fetchCalls.length;
    expect(callsBeforeToggle).toBe(1);

    // Activate a filter preset so the filter summary with dates is rendered.
    const presetLink = container.querySelector<HTMLAnchorElement>(
      'nav[aria-label="Activity filter presets"] a',
    );
    if (!presetLink) throw new Error("Expected preset link");
    act(() => {
      presetLink.click();
    });

    const timeGroup = container.querySelector(
      '[role="group"][aria-label="Timestamp display mode"]',
    );
    if (!timeGroup) throw new Error("Expected timestamp display mode group");
    const localButton = Array.from(timeGroup.querySelectorAll("button")).find(
      (btn) => btn.textContent === "Local",
    );
    const utcButton = Array.from(timeGroup.querySelectorAll("button")).find(
      (btn) => btn.textContent === "UTC",
    );
    if (!localButton || !utcButton) throw new Error("Expected Local and UTC buttons");

    // Default mode is Local.
    expect(localButton.getAttribute("aria-pressed")).toBe("true");
    expect(utcButton.getAttribute("aria-pressed")).toBe("false");

    const rowTimesLocal = Array.from(
      container.querySelectorAll<HTMLTimeElement>("article > div:first-child time"),
    );
    expect(rowTimesLocal.map((el) => el.getAttribute("dateTime"))).toEqual([
      t1.origin.observedAt,
      t2.origin.observedAt,
    ]);
    expect(rowTimesLocal.map((el) => el.textContent)).toEqual([
      formatActivityTimestamp(t1.origin.observedAt, "local"),
      formatActivityTimestamp(t2.origin.observedAt, "local"),
    ]);

    const filterSummaryLocal = container.querySelector('[data-filter-summary="time-window"]');
    expect(filterSummaryLocal?.textContent).toContain("Filter summary (Local):");
    expect(filterSummaryLocal?.textContent).toContain(
      formatActivityTimestamp(t2.origin.observedAt, "local"),
    );
    expect(filterSummaryLocal?.textContent).toContain(
      formatActivityTimestamp(t1.origin.observedAt, "local"),
    );

    // Enable day grouping and switch to UTC.
    const groupToggle = container.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!groupToggle) throw new Error("Expected group-by-day checkbox");
    act(() => {
      groupToggle.click();
    });
    act(() => {
      utcButton.click();
    });

    expect(localButton.getAttribute("aria-pressed")).toBe("false");
    expect(utcButton.getAttribute("aria-pressed")).toBe("true");

    // Switching time mode must not trigger an extra API fetch.
    expect(control.fetchCalls.length).toBe(callsBeforeToggle);

    // Same canonical row order and same source dateTime instants, now rendered in UTC.
    const rowHrefsUtc = Array.from(
      container.querySelectorAll<HTMLAnchorElement>('article a[href^="/transfers/"]'),
    ).map((a) => a.getAttribute("href"));
    expect(rowHrefsUtc).toEqual([
      `/transfers/${t1.origin.txHash}`,
      `/transfers/${t2.origin.txHash}`,
    ]);

    const rowTimesUtc = Array.from(
      container.querySelectorAll<HTMLTimeElement>("article > div:first-child time"),
    );
    expect(rowTimesUtc.map((el) => el.getAttribute("dateTime"))).toEqual([
      t1.origin.observedAt,
      t2.origin.observedAt,
    ]);
    expect(rowTimesUtc.map((el) => el.textContent)).toEqual([
      "2026-12-17 23:45:00 UTC",
      "2026-12-17 10:15:00 UTC",
    ]);

    // Filter summary and day heading also switch to UTC.
    const filterSummaryUtc = container.querySelector('[data-filter-summary="time-window"]');
    expect(filterSummaryUtc?.textContent).toContain("Filter summary (UTC):");
    expect(filterSummaryUtc?.textContent).toContain(
      "2026-12-17 10:15:00 UTC to 2026-12-17 23:45:00 UTC",
    );

    const dayHeading = container.querySelector("section[aria-label^='Transfers on '] h2");
    expect(dayHeading?.textContent).toContain("(UTC)");

    // Pagination still uses the exact unchanged API cursor.
    const nextButton = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent === "Next",
    );
    expect(nextButton?.disabled).toBe(false);
    act(() => {
      nextButton?.click();
    });

    for (let i = 0; i < 20; i++) {
      if (container.querySelector(`a[href="/transfers/${t3.origin.txHash}"]`)) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }

    expect(control.fetchCalls[control.fetchCalls.length - 1]?.cursor).toBe("cursor-page-2");
    const page2Time = container.querySelector<HTMLTimeElement>("article > div:first-child time");
    expect(page2Time?.getAttribute("dateTime")).toBe(t3.origin.observedAt);
    expect(page2Time?.textContent).toBe("2026-12-16 05:00:00 UTC");
  });
});
