// @vitest-environment jsdom

import { act, Suspense, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "../src/api";
import type { FormattedTransfer } from "../src/api";
import type { TransactionResult } from "../src/contracts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TX_HASH = "a".repeat(64);
const DEST_TX_HASH = "0x" + "c".repeat(64);
const PREV_TX_HASH = "0x" + "d".repeat(64);

const control = vi.hoisted(() => ({
  origin: null as TransactionResult | null,
  record: null as FormattedTransfer | null,
}));

function makeTransfer(overrides: Partial<FormattedTransfer> = {}): FormattedTransfer {
  return {
    id: "77",
    stage: "delivered",
    route: 0,
    origin: {
      chain: "stellar-testnet",
      nonce: "1",
      sender: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
      token: "CUSDC",
      symbol: "USDC",
      decimals: 7,
      grossAmount: "10000000",
      fee: "30000",
      netAmount: "9970000",
      block: "100",
      txHash: TX_HASH,
      observedAt: "2026-12-16T12:00:00.000Z",
    },
    destination: {
      chain: "unregistered-chain-99",
      recipient: "0x" + "1".repeat(40),
      token: "0x" + "2".repeat(40),
      symbol: "USDC",
      decimals: 6,
      amount: "997000",
      delivered: true,
      block: "200",
      txHash: DEST_TX_HASH,
      deliveredAt: "2026-12-16T12:05:00.000Z",
    },
    rail: null,
    claim: null,
    ...overrides,
  };
}

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return {
    default: (props: { href: string; className?: string; children?: ReactNode }) =>
      createElement("a", { href: props.href, className: props.className }, props.children),
  };
});

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("../src/contracts", () => ({
  readTransaction: vi.fn(() => Promise.resolve(control.origin)),
  errorMessage: (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
}));

vi.mock("../src/api", async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    fetchTransferByTx: vi.fn(() => Promise.resolve(control.record)),
    subscribeTransferActivity: vi.fn(() => () => undefined),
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

const { default: TransferDetailPage } = await import("../src/app/transfers/[txHash]/page");

describe("Unknown chain explorer handling on TransferDetailPage (issue 344)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    control.origin = { status: "confirmed", txHash: TX_HASH };
    control.record = makeTransfer();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.restoreAllMocks();
  });

  async function renderDetailAndWait(): Promise<void> {
    const params = Promise.resolve({ txHash: TX_HASH });
    await act(async () => {
      root.render(
        <Suspense fallback={null}>
          <TransferDetailPage params={params} />
        </Suspense>,
      );
      await params;
    });
    for (let i = 0; i < 30; i++) {
      if (container.querySelector('[aria-label="Indexed transfer status"]')) {
        return;
      }
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    throw new Error("Indexed transfer status section did not render.");
  }

  it("never falls back to Sepolia explorer for an unregistered chain and renders copyable identifiers", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    control.record = makeTransfer({
      proofRevision: {
        status: "superseded",
        previousTxHash: PREV_TX_HASH,
        replacementTxHash: null,
        reason: "reorg",
      },
    });

    await renderDetailAndWait();

    const externalLinks = Array.from(
      container.querySelectorAll<HTMLAnchorElement>('a[target="_blank"]'),
    );
    expect(
      externalLinks.some((link) => link.getAttribute("href")?.includes("sepolia.etherscan.io")),
    ).toBe(false);
    // Known Stellar source explorer links remain intact.
    expect(
      externalLinks.some(
        (link) =>
          link.getAttribute("href") === `https://stellar.expert/explorer/testnet/tx/${TX_HASH}`,
      ),
    ).toBe(true);

    // Destination and proof revision identifiers are shown as copyable values with no explorer link.
    const destCopyable = container.querySelector(
      '[data-copyable-identifier="destination transaction hash"]',
    );
    expect(destCopyable).not.toBeNull();
    expect(destCopyable?.textContent).toContain(DEST_TX_HASH);
    expect(destCopyable?.querySelector("a")).toBeNull();

    const copyBtn = destCopyable?.querySelector<HTMLButtonElement>("button");
    if (!copyBtn) throw new Error("Expected copy button for destination transaction hash");
    await act(async () => {
      copyBtn.click();
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith(DEST_TX_HASH);

    const prevCopyable = container.querySelector(
      '[data-copyable-identifier="original destination transaction hash"]',
    );
    expect(prevCopyable).not.toBeNull();
    expect(prevCopyable?.textContent).toContain(PREV_TX_HASH);
    expect(prevCopyable?.querySelector("a")).toBeNull();
  });

  it("keeps registered destination network explorer links unchanged", async () => {
    control.record = makeTransfer({
      destination: {
        ...makeTransfer().destination,
        chain: "base-sepolia",
      },
    });

    await renderDetailAndWait();

    const externalLinks = Array.from(
      container.querySelectorAll<HTMLAnchorElement>('a[target="_blank"]'),
    );
    expect(
      externalLinks.some(
        (link) => link.getAttribute("href") === `https://sepolia.basescan.org/tx/${DEST_TX_HASH}`,
      ),
    ).toBe(true);
    expect(
      container.querySelector('[data-copyable-identifier="destination transaction hash"]'),
    ).toBeNull();
  });
});
