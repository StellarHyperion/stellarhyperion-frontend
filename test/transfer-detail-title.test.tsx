// @vitest-environment jsdom

import { act, Suspense, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "../src/api";
import type { FormattedTransfer } from "../src/api";
import type { TransactionResult } from "../src/contracts";
import {
  browserTitle,
  transferDetailTitle,
  TRANSFER_DETAIL_MISSING_TITLE,
  TRANSFER_DETAIL_TITLE,
} from "../src/lib/transfer-detail-title";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TX_HASH = "a".repeat(64);
const NEXT_TX_HASH = "c".repeat(64);

const control = vi.hoisted(() => ({
  origin: null as TransactionResult | null,
  record: null as FormattedTransfer | null,
}));

function makeTransfer(txHash: string): FormattedTransfer {
  return {
    id: "42",
    stage: "delivering",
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
      txHash,
      observedAt: "2026-12-16T12:00:00.000Z",
    },
    destination: {
      chain: "sepolia",
      recipient: "0x" + "1".repeat(40),
      token: "0x" + "2".repeat(40),
      symbol: "USDC",
      decimals: 6,
      amount: null,
      delivered: false,
      block: null,
      txHash: null,
      deliveredAt: null,
    },
    rail: null,
    claim: null,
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

describe("transfer detail browser title", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    control.origin = null;
    control.record = null;
    document.title = "";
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

  async function renderDetail(txHash: string, key: string): Promise<void> {
    const params = Promise.resolve({ txHash });
    await act(async () => {
      root.render(
        <Suspense fallback={null}>
          <TransferDetailPage key={key} params={params} />
        </Suspense>,
      );
      await params;
    });
    for (let turn = 0; turn < 30; turn += 1) {
      if (container.querySelector("[data-proof-leg]")) return;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    throw new Error("Transfer detail page did not finish loading.");
  }

  it("labels Activity and a transfer detail differently and never embeds the hash", async () => {
    const activity = await import("../src/app/transfers/layout");
    const detail = await import("../src/app/transfers/[txHash]/layout");
    expect(activity.metadata.title).toBe("Activity");
    expect(detail.metadata.title).toBe("Transfer detail");

    control.record = makeTransfer(TX_HASH);
    await renderDetail(TX_HASH, "first");
    expect(document.title).toBe(browserTitle(TRANSFER_DETAIL_TITLE));
    expect(document.title).not.toContain(TX_HASH);
  });

  it("uses a fallback title when the indexer has no transfer for the hash", async () => {
    await renderDetail(TX_HASH, "missing");
    expect(document.title).toBe(browserTitle(TRANSFER_DETAIL_MISSING_TITLE));
  });

  it("updates the title on client-side navigation between transfers", async () => {
    control.record = makeTransfer(TX_HASH);
    await renderDetail(TX_HASH, "first");
    expect(document.title).toBe(browserTitle(TRANSFER_DETAIL_TITLE));

    control.record = null;
    await renderDetail(NEXT_TX_HASH, "second");
    expect(document.title).toBe(browserTitle(TRANSFER_DETAIL_MISSING_TITLE));
    expect(document.title).not.toContain(NEXT_TX_HASH);
  });

  it("keeps the fallback title for an invalid hash without a chain lookup", async () => {
    const params = Promise.resolve({ txHash: "not-a-hash" });
    await act(async () => {
      root.render(
        <Suspense fallback={null}>
          <TransferDetailPage key="invalid" params={params} />
        </Suspense>,
      );
      await params;
    });
    expect(container.textContent).toContain("Invalid transaction hash");
    expect(document.title).toBe(browserTitle(TRANSFER_DETAIL_MISSING_TITLE));
  });

  it("treats the loading state as detail rather than missing", () => {
    expect(transferDetailTitle({ loading: true, found: false })).toBe(TRANSFER_DETAIL_TITLE);
    expect(transferDetailTitle({ loading: false, found: true })).toBe(TRANSFER_DETAIL_TITLE);
    expect(transferDetailTitle({ loading: false, found: false })).toBe(
      TRANSFER_DETAIL_MISSING_TITLE,
    );
  });
});
