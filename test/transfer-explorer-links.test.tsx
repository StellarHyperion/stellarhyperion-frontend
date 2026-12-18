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
const TRAILING_EMPTY_EXPLORER_SEGMENT = /\/(?:tx|address|account|contract)\/?$/;

const control = vi.hoisted(() => ({
  origin: null as TransactionResult | null,
  record: null as FormattedTransfer | null,
}));

function makeTransfer(overrides: Partial<FormattedTransfer> = {}): FormattedTransfer {
  return {
    id: "55",
    stage: "delivering",
    route: 0,
    origin: {
      chain: "stellar-testnet",
      nonce: "1",
      sender: "",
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
      recipient: "",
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

vi.mock("../src/components/bridge/AssetPicker", async () => {
  const { createElement } = await import("react");
  return {
    CopyableAddress: (props: { value: string }) => createElement("span", null, props.value),
  };
});

const { default: TransferDetailPage } = await import("../src/app/transfers/[txHash]/page");
const { TransferList } = await import("../src/components/transfers/TransferList");

function assertNoEmptyOrMisleadingExternalLinks(rootElement: HTMLElement): HTMLAnchorElement[] {
  const externalLinks = Array.from(
    rootElement.querySelectorAll<HTMLAnchorElement>('a[target="_blank"]'),
  );
  for (const link of externalLinks) {
    const href = link.getAttribute("href")?.trim() ?? "";
    expect(href.length).toBeGreaterThan(0);
    expect(href).toMatch(/^https:\/\//);
    expect(href).not.toMatch(TRAILING_EMPTY_EXPLORER_SEGMENT);
  }
  return externalLinks;
}

describe("Transaction explorer links with optional identifiers absent (issue 350)", () => {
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

  it("omits destination and account explorer links when destination hash and optional account IDs are absent", async () => {
    control.record = makeTransfer({
      origin: { ...makeTransfer().origin, sender: "" },
      destination: {
        ...makeTransfer().destination,
        recipient: "",
        txHash: null,
      },
    });

    await renderDetailAndWait();

    const externalLinks = assertNoEmptyOrMisleadingExternalLinks(container);
    expect(externalLinks.length).toBeGreaterThan(0);
    expect(
      externalLinks.every(
        (link) =>
          link.getAttribute("href") === `https://stellar.expert/explorer/testnet/tx/${TX_HASH}`,
      ),
    ).toBe(true);
    expect(container.textContent).toContain("Recipient: Unavailable");
  });

  it("does not emit empty external links when destination or proof revision hashes are whitespace-only", async () => {
    control.record = makeTransfer({
      destination: {
        ...makeTransfer().destination,
        recipient: "   ",
        txHash: "   ",
      },
      proofRevision: {
        status: "invalidated",
        previousTxHash: "   ",
        replacementTxHash: null,
        reason: "destination reorg",
      },
    });

    await renderDetailAndWait();

    const externalLinks = assertNoEmptyOrMisleadingExternalLinks(container);
    expect(
      externalLinks.every((link) => !link.getAttribute("href")?.includes("etherscan.io")),
    ).toBe(true);
    expect(container.textContent).toContain("Recipient: Unavailable");
  });

  it("omits empty account and destination transaction links in TransferList when optional IDs are absent", () => {
    const record = makeTransfer({
      origin: { ...makeTransfer().origin, sender: "" },
      destination: {
        ...makeTransfer().destination,
        recipient: "  ",
        txHash: null,
      },
    });

    act(() => {
      root.render(<TransferList transfers={[record]} />);
    });

    const externalLinks = assertNoEmptyOrMisleadingExternalLinks(container);
    expect(externalLinks).toHaveLength(2);
    expect(
      externalLinks.every(
        (link) =>
          link.getAttribute("href") === `https://stellar.expert/explorer/testnet/tx/${TX_HASH}`,
      ),
    ).toBe(true);
    expect(container.textContent).toContain("from unavailable");
    expect(container.textContent).toContain("to unavailable");
  });
});
