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
const DEST_HASH = "0x" + "b".repeat(64);

const control = vi.hoisted(() => ({
  origin: null as TransactionResult | null,
  record: null as FormattedTransfer | null,
}));

function makeTransfer(overrides: Partial<FormattedTransfer> = {}): FormattedTransfer {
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
      txHash: TX_HASH,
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

describe("TransferDetailPage proof leg status (issue 346)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    control.origin = null;
    control.record = null;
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

  async function renderAndWaitForProofLeg(): Promise<HTMLElement> {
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
      const panel = container.querySelector<HTMLElement>("[data-proof-leg]");
      if (panel) return panel;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    throw new Error("Proof leg panel did not render.");
  }

  it("shows missing source proof when neither chain RPC nor indexer confirms the source", async () => {
    control.origin = { status: "pending", txHash: TX_HASH };
    control.record = null;

    const panel = await renderAndWaitForProofLeg();
    expect(panel.getAttribute("data-proof-leg")).toBe("missing-source");
    expect(panel.textContent).toContain("Missing source proof.");
    expect(panel.textContent).toContain("No confirmed source transaction proof is available yet.");
    expect(panel.textContent).not.toMatch(/\d+%/);
  });

  it("shows missing destination record when source is confirmed but no destination is indexed", async () => {
    control.origin = { status: "confirmed", txHash: TX_HASH };
    control.record = makeTransfer({
      stage: "attesting",
      destination: {
        ...makeTransfer().destination,
        delivered: false,
        txHash: null,
      },
    });

    const panel = await renderAndWaitForProofLeg();
    expect(panel.getAttribute("data-proof-leg")).toBe("missing-destination-record");
    expect(panel.textContent).toContain("Missing destination record.");
    expect(panel.textContent).toContain("no destination transaction record has been indexed yet");
    expect(panel.textContent).not.toMatch(/\d+%/);
  });

  it("shows discovered destination awaiting verification when candidate destination tx exists", async () => {
    control.origin = { status: "confirmed", txHash: TX_HASH };
    control.record = makeTransfer({
      stage: "delivering",
      destination: {
        ...makeTransfer().destination,
        delivered: false,
        txHash: DEST_HASH,
      },
    });

    const panel = await renderAndWaitForProofLeg();
    expect(panel.getAttribute("data-proof-leg")).toBe("destination-awaiting-verification");
    expect(panel.textContent).toContain("Destination discovered, awaiting verification.");
    expect(panel.textContent).toContain("awaiting verification");
    expect(panel.textContent).not.toMatch(/\d+%/);
  });
});
