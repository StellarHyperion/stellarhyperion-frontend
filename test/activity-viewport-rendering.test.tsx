// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "../src/api";
import type { FormattedTransfer, TransfersResponse } from "../src/api";
import { shortenTxHash } from "../src/lib/format";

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

function toPixels(value: string, unit: string): number {
  const numeric = Number(value);
  return unit === "rem" ? numeric * 16 : numeric;
}

function evaluateWidthMediaQuery(query: string, width: number): boolean {
  const maxMatch = /\(\s*(?:max-width\s*:\s*|width\s*<=\s*)(\d+(?:\.\d+)?)(px|rem)\s*\)/i.exec(
    query,
  );
  if (maxMatch?.[1] && maxMatch[2]) {
    return width <= toPixels(maxMatch[1], maxMatch[2]);
  }
  const minMatch = /\(\s*(?:min-width\s*:\s*|width\s*>=\s*)(\d+(?:\.\d+)?)(px|rem)\s*\)/i.exec(
    query,
  );
  if (minMatch?.[1] && minMatch[2]) {
    return width >= toPixels(minMatch[1], minMatch[2]);
  }
  return false;
}

interface ViewportController {
  resize: (width: number, height: number) => void;
  restore: () => void;
}

function installMockViewport(initialWidth: number, initialHeight: number): ViewportController {
  let currentWidth = initialWidth;
  let currentHeight = initialHeight;

  const originalInnerWidth = Object.getOwnPropertyDescriptor(window, "innerWidth");
  const originalInnerHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");
  const originalMatchMedia = Object.getOwnPropertyDescriptor(window, "matchMedia");

  const lists = new Set<{
    media: string;
    matches: boolean;
    listeners: Set<(event: MediaQueryListEvent) => void>;
  }>();

  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    get: () => currentWidth,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    get: () => currentHeight,
  });

  const matchMediaMock = vi.fn((query: string): MediaQueryList => {
    const entry = {
      media: query,
      matches: evaluateWidthMediaQuery(query, currentWidth),
      listeners: new Set<(event: MediaQueryListEvent) => void>(),
    };
    lists.add(entry);

    return {
      media: query,
      get matches() {
        return entry.matches;
      },
      onchange: null,
      addEventListener: (type: string, listener: EventListenerOrEventListenerObject | null) => {
        if (type === "change" && typeof listener === "function") {
          entry.listeners.add(listener);
        }
      },
      removeEventListener: (type: string, listener: EventListenerOrEventListenerObject | null) => {
        if (type === "change" && typeof listener === "function") {
          entry.listeners.delete(listener);
        }
      },
      dispatchEvent: () => true,
    } as unknown as MediaQueryList;
  });

  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: matchMediaMock,
  });

  return {
    resize(width: number, height: number) {
      currentWidth = width;
      currentHeight = height;
      for (const entry of lists) {
        const nextMatches = evaluateWidthMediaQuery(entry.media, currentWidth);
        if (nextMatches !== entry.matches) {
          entry.matches = nextMatches;
          const event = {
            matches: nextMatches,
            media: entry.media,
          } as MediaQueryListEvent;
          for (const listener of entry.listeners) {
            listener(event);
          }
        }
      }
      window.dispatchEvent(new Event("resize"));
    },
    restore() {
      if (originalInnerWidth) {
        Object.defineProperty(window, "innerWidth", originalInnerWidth);
      }
      if (originalInnerHeight) {
        Object.defineProperty(window, "innerHeight", originalInnerHeight);
      }
      if (originalMatchMedia) {
        Object.defineProperty(window, "matchMedia", originalMatchMedia);
      }
    },
  };
}

function getRenderedRowIdentities(container: HTMLElement): {
  hrefs: string[];
  shortHashes: string[];
} {
  const articles = Array.from(
    container.querySelectorAll<HTMLElement>('[role="feed"][aria-label="Transfers list"] article'),
  );
  const hrefs = articles.map((article) => {
    const link = article.querySelector<HTMLAnchorElement>('a[href^="/transfers/"]');
    return link?.getAttribute("href") ?? "";
  });
  const shortHashes = articles.map((article) => {
    const match = /\(tx:\s*([^)]+)\)/.exec(article.textContent);
    return match?.[1]?.trim() ?? "";
  });
  return { hrefs, shortHashes };
}

function assertFocusedActionAccessible(element: HTMLElement): void {
  expect(document.activeElement).toBe(element);
  expect(element.isConnected).toBe(true);
  expect(element.tabIndex).toBeGreaterThanOrEqual(0);
  if ("disabled" in element) {
    expect((element as HTMLButtonElement | HTMLInputElement).disabled).toBe(false);
  }
  let node: HTMLElement | null = element;
  while (node) {
    expect(node.hidden).toBe(false);
    expect(node.getAttribute("aria-hidden")).not.toBe("true");
    expect(node.hasAttribute("inert")).toBe(false);
    node = node.parentElement;
  }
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
      if (!control.fetchHandler) {
        return Promise.reject(new Error("Missing mock fetchHandler"));
      }
      return control.fetchHandler(query);
    }),
    reconcileTransfers: vi.fn(() => Promise.resolve([])),
  };
});

const { default: TransfersPage } = await import("../src/app/transfers/page");

describe("Activity compact and narrow viewport rendering (issue 341)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let viewport: ViewportController;

  beforeEach(() => {
    window.history.replaceState(null, "", "/transfers");
    control.fetchHandler = null;
    viewport = installMockViewport(1024, 800);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    viewport.restore();
  });

  it("keeps rows identifiable, ordered, and focused action accessible across a compact-to-narrow resize while data is loading", async () => {
    const t1 = makeTransfer("1", "1".repeat(64), "2026-12-17T12:00:00.000Z");
    const t2 = makeTransfer("2", "2".repeat(64), "2026-12-17T11:00:00.000Z");
    const t3 = makeTransfer("3", "3".repeat(64), "2026-12-17T10:00:00.000Z");

    const deferred = createDeferred<TransfersResponse>();
    const requestState = { started: false };
    control.fetchHandler = () => {
      requestState.started = true;
      return deferred.promise;
    };

    act(() => {
      root.render(<TransfersPage />);
    });

    for (let i = 0; i < 20; i++) {
      if (requestState.started) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    expect(requestState.started).toBe(true);
    expect(container.textContent).toContain("Loading indexed transfers...");

    // Focus an interactive action while the initial load is still in flight.
    const presetLink = container.querySelector<HTMLAnchorElement>(
      'nav[aria-label="Activity filter presets"] a',
    );
    if (!presetLink) throw new Error("Expected preset link to be rendered");
    act(() => {
      presetLink.focus();
    });
    assertFocusedActionAccessible(presetLink);

    // Switch viewport from compact (1024px) to narrow (375px) while data is still loading.
    act(() => {
      viewport.resize(375, 812);
    });
    expect(window.matchMedia("(width <= 40rem)").matches).toBe(true);
    assertFocusedActionAccessible(presetLink);

    // Resolve the in-flight transfer request in the narrow viewport.
    await act(async () => {
      deferred.resolve({
        transfers: [t1, t2, t3],
        limit: 20,
        offset: 0,
        count: 3,
        hasMore: false,
      });
      await deferred.promise;
    });

    const expectedHrefs = [t1, t2, t3].map((t) => `/transfers/${t.origin.txHash}`);
    const expectedShortHashes = [t1, t2, t3].map((t) => shortenTxHash(t.origin.txHash));

    expect(getRenderedRowIdentities(container)).toEqual({
      hrefs: expectedHrefs,
      shortHashes: expectedShortHashes,
    });
    assertFocusedActionAccessible(presetLink);

    // Resize back to compact (1280px) and verify rows and focus remain intact.
    act(() => {
      viewport.resize(1280, 900);
    });
    expect(window.matchMedia("(width <= 40rem)").matches).toBe(false);
    expect(getRenderedRowIdentities(container)).toEqual({
      hrefs: expectedHrefs,
      shortHashes: expectedShortHashes,
    });
    assertFocusedActionAccessible(presetLink);
  });

  it("preserves row order, identity, and a focused row action when switching between narrow and compact viewports", async () => {
    viewport.resize(375, 812);

    const t1 = makeTransfer("10", "a".repeat(64), "2026-12-17T15:00:00.000Z");
    const t2 = makeTransfer("20", "b".repeat(64), "2026-12-17T14:00:00.000Z");
    const t3 = makeTransfer("30", "c".repeat(64), "2026-12-17T13:00:00.000Z");

    control.fetchHandler = () =>
      Promise.resolve({
        transfers: [t1, t2, t3],
        limit: 20,
        offset: 0,
        count: 3,
        hasMore: false,
      });

    act(() => {
      root.render(<TransfersPage />);
    });

    for (let i = 0; i < 20; i++) {
      if (container.querySelectorAll('article a[href^="/transfers/"]').length === 3) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }

    const expectedHrefs = [t1, t2, t3].map((t) => `/transfers/${t.origin.txHash}`);
    const expectedShortHashes = [t1, t2, t3].map((t) => shortenTxHash(t.origin.txHash));
    expect(getRenderedRowIdentities(container)).toEqual({
      hrefs: expectedHrefs,
      shortHashes: expectedShortHashes,
    });

    // Focus the detail link on the second transfer row.
    const secondRowLink = container.querySelector<HTMLAnchorElement>(
      `a[href="/transfers/${t2.origin.txHash}"]`,
    );
    if (!secondRowLink) throw new Error("Expected second row detail link");
    act(() => {
      secondRowLink.focus();
    });
    assertFocusedActionAccessible(secondRowLink);

    // Switch narrow -> compact -> narrow.
    act(() => {
      viewport.resize(1280, 900);
    });
    expect(getRenderedRowIdentities(container)).toEqual({
      hrefs: expectedHrefs,
      shortHashes: expectedShortHashes,
    });
    assertFocusedActionAccessible(secondRowLink);

    act(() => {
      viewport.resize(375, 812);
    });
    expect(getRenderedRowIdentities(container)).toEqual({
      hrefs: expectedHrefs,
      shortHashes: expectedShortHashes,
    });
    assertFocusedActionAccessible(secondRowLink);

    // Focus an expandable proof summary in row 1 and resize to compact.
    const proofSummaries = Array.from(
      container.querySelectorAll<HTMLElement>("article summary"),
    ).filter((summary) => summary.textContent.trim() === "Inspect proof evidence");
    expect(proofSummaries).toHaveLength(3);
    const firstProofSummary = proofSummaries[0];
    if (!firstProofSummary) throw new Error("Expected first proof summary");
    act(() => {
      firstProofSummary.focus();
    });
    assertFocusedActionAccessible(firstProofSummary);

    act(() => {
      viewport.resize(1024, 800);
    });
    expect(getRenderedRowIdentities(container)).toEqual({
      hrefs: expectedHrefs,
      shortHashes: expectedShortHashes,
    });
    assertFocusedActionAccessible(firstProofSummary);
  });

  it("preserves grouped row identity, order, and focus when resizing during a page transition load", async () => {
    const p1a = makeTransfer("101", "d".repeat(64), "2026-12-17T08:00:00.000Z");
    const p1b = makeTransfer("102", "e".repeat(64), "2026-12-16T20:00:00.000Z");
    const p2a = makeTransfer("103", "f".repeat(64), "2026-12-16T10:00:00.000Z");
    const p2b = makeTransfer("104", "9".repeat(64), "2026-12-15T18:00:00.000Z");

    const page2Deferred = createDeferred<TransfersResponse>();
    const page2State = { requested: false };

    control.fetchHandler = (query) => {
      if (query.cursor === "page-2") {
        page2State.requested = true;
        return page2Deferred.promise;
      }
      return Promise.resolve({
        transfers: [p1a, p1b],
        limit: 20,
        offset: 0,
        count: 2,
        hasMore: true,
        nextCursor: "page-2",
      });
    };

    act(() => {
      root.render(<TransfersPage />);
    });

    for (let i = 0; i < 20; i++) {
      if (container.querySelectorAll('article a[href^="/transfers/"]').length === 2) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }

    const groupCheckbox = container.querySelector<HTMLInputElement>('input[type="checkbox"]');
    if (!groupCheckbox) throw new Error("Expected group-by-day checkbox");
    act(() => {
      groupCheckbox.click();
    });

    const nextButton = Array.from(container.querySelectorAll("button")).find(
      (btn) => btn.textContent === "Next",
    );
    expect(nextButton?.disabled).toBe(false);

    // Focus the grouping control before requesting page 2, then resize while page 2 is loading.
    act(() => {
      nextButton?.click();
    });
    for (let i = 0; i < 20; i++) {
      if (page2State.requested) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    expect(page2State.requested).toBe(true);

    act(() => {
      groupCheckbox.focus();
    });
    assertFocusedActionAccessible(groupCheckbox);

    act(() => {
      viewport.resize(375, 812);
    });
    assertFocusedActionAccessible(groupCheckbox);

    await act(async () => {
      page2Deferred.resolve({
        transfers: [p2a, p2b],
        limit: 20,
        offset: 20,
        count: 2,
        hasMore: false,
      });
      await page2Deferred.promise;
    });

    expect(getRenderedRowIdentities(container)).toEqual({
      hrefs: [`/transfers/${p2a.origin.txHash}`, `/transfers/${p2b.origin.txHash}`],
      shortHashes: [shortenTxHash(p2a.origin.txHash), shortenTxHash(p2b.origin.txHash)],
    });
    assertFocusedActionAccessible(groupCheckbox);
  });

  it("adapts TransferList CSS for narrow viewports without hiding row actions", () => {
    const css = readFileSync(
      join(__dirname, "..", "src/components/transfers/TransferList.module.css"),
      "utf-8",
    );
    const narrowBlock = /@media\s*\(width\s*<=\s*40rem\)\s*\{([\s\S]*?)\n\}/.exec(css);
    expect(narrowBlock).not.toBeNull();
    const blockBody = narrowBlock?.[1] ?? "";
    expect(blockBody).toContain(".cardBody");
    expect(blockBody).toContain("grid-template-columns: minmax(0, 1fr);");
    expect(blockBody).not.toMatch(/display\s*:\s*none/);
    expect(blockBody).not.toMatch(/visibility\s*:\s*hidden/);
  });
});
