// @vitest-environment jsdom

import { act, Suspense, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "../src/api";
import type { FormattedTransfer } from "../src/api";
import type { TransactionResult } from "../src/contracts";
import {
  buildTransferSectionUrl,
  DESTINATION_DETAILS_SECTION_ID,
  parseTransferSectionFragment,
  SOURCE_DETAILS_SECTION_ID,
} from "../src/lib/transfer-section-links";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TX_HASH = "a".repeat(64);
const OTHER_TX_HASH = "f".repeat(64);
const DEST_HASH = "0x" + "b".repeat(64);

const control = vi.hoisted(() => ({
  origin: null as TransactionResult | null,
  record: null as FormattedTransfer | null,
  readTransactionMock:
    vi.fn<(txHash: string, signal?: AbortSignal) => Promise<TransactionResult | null>>(),
  fetchTransferByTxMock:
    vi.fn<(txHash: string, signal?: AbortSignal) => Promise<FormattedTransfer | null>>(),
}));

function makeTransfer(overrides: Partial<FormattedTransfer> = {}): FormattedTransfer {
  return {
    id: "42",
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
      chain: "sepolia",
      recipient: "0x" + "1".repeat(40),
      token: "0x" + "2".repeat(40),
      symbol: "USDC",
      decimals: 6,
      amount: "997000",
      delivered: true,
      block: "200",
      txHash: DEST_HASH,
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
  readTransaction: control.readTransactionMock,
  errorMessage: (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
}));

vi.mock("../src/api", async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    fetchTransferByTx: control.fetchTransferByTxMock,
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

describe("transfer section fragment helpers (issue 348)", () => {
  it("builds normal URL fragments with stable section IDs", () => {
    expect(
      buildTransferSectionUrl(
        `https://hyperion.example/transfers/${TX_HASH}`,
        SOURCE_DETAILS_SECTION_ID,
      ),
    ).toBe(`https://hyperion.example/transfers/${TX_HASH}#source-details`);

    expect(
      buildTransferSectionUrl(
        `https://hyperion.example/transfers/${TX_HASH}?asset=USDC#source-details`,
        DESTINATION_DETAILS_SECTION_ID,
      ),
    ).toBe(`https://hyperion.example/transfers/${TX_HASH}?asset=USDC#destination-details`);
  });

  it("recognizes only known section fragments and ignores arbitrary hashes", () => {
    expect(parseTransferSectionFragment("#source-details")).toBe("source-details");
    expect(parseTransferSectionFragment("#destination-details")).toBe("destination-details");
    expect(parseTransferSectionFragment("")).toBeNull();
    expect(parseTransferSectionFragment(`#${OTHER_TX_HASH}`)).toBeNull();
  });
});

describe("TransferDetailPage section sharing and direct fragment navigation (issue 348)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    control.origin = { status: "confirmed", txHash: TX_HASH };
    control.record = makeTransfer();
    control.readTransactionMock.mockReset();
    control.fetchTransferByTxMock.mockReset();
    control.readTransactionMock.mockImplementation(() => Promise.resolve(control.origin));
    control.fetchTransferByTxMock.mockImplementation(() => Promise.resolve(control.record));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    window.history.replaceState(null, "", `/transfers/${TX_HASH}`);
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
      if (
        document.getElementById(SOURCE_DETAILS_SECTION_ID) &&
        document.getElementById(DESTINATION_DETAILS_SECTION_ID)
      ) {
        await act(async () => {
          await new Promise((resolve) => setTimeout(resolve, 25));
        });
        return;
      }
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }
    throw new Error("Source and destination detail sections did not render.");
  }

  it("supports direct navigation to #destination-details without extra lookups", async () => {
    window.history.replaceState(
      null,
      "",
      `/transfers/${TX_HASH}#${DESTINATION_DETAILS_SECTION_ID}`,
    );
    const scrollIntoView = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoView,
    });

    await renderDetailAndWait();

    const destSection = document.getElementById(DESTINATION_DETAILS_SECTION_ID);
    expect(destSection).not.toBeNull();
    expect(document.activeElement).toBe(destSection);
    expect(scrollIntoView).toHaveBeenCalledTimes(1);

    // Changing the fragment locally moves focus without triggering any additional fetch.
    const callsAfterInitialLoad = {
      readTransaction: control.readTransactionMock.mock.calls.length,
      fetchTransferByTx: control.fetchTransferByTxMock.mock.calls.length,
    };

    window.history.replaceState(null, "", `/transfers/${TX_HASH}#${SOURCE_DETAILS_SECTION_ID}`);
    act(() => {
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });

    const sourceSection = document.getElementById(SOURCE_DETAILS_SECTION_ID);
    expect(document.activeElement).toBe(sourceSection);
    expect(control.readTransactionMock).toHaveBeenCalledTimes(
      callsAfterInitialLoad.readTransaction,
    );
    expect(control.fetchTransferByTxMock).toHaveBeenCalledTimes(
      callsAfterInitialLoad.fetchTransferByTx,
    );
  });

  it("does not trigger a hash lookup when an arbitrary tx hash appears in the URL fragment", async () => {
    window.history.replaceState(null, "", `/transfers/${TX_HASH}#${OTHER_TX_HASH}`);

    await renderDetailAndWait();

    for (const call of control.readTransactionMock.mock.calls) {
      expect(call[0]).toBe(TX_HASH);
    }
    for (const call of control.fetchTransferByTxMock.mock.calls) {
      expect(call[0]).toBe(TX_HASH);
    }
    expect(control.readTransactionMock).not.toHaveBeenCalledWith(OTHER_TX_HASH, expect.anything());
    expect(control.fetchTransferByTxMock).not.toHaveBeenCalledWith(
      OTHER_TX_HASH,
      expect.anything(),
    );
  });

  it("copies shareable section fragment links and reports clipboard feedback", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    await renderDetailAndWait();

    const sourceSection = document.getElementById(SOURCE_DETAILS_SECTION_ID);
    const destSection = document.getElementById(DESTINATION_DETAILS_SECTION_ID);
    const sourceCopyBtn = Array.from(sourceSection?.querySelectorAll("button") ?? []).find(
      (btn) => btn.textContent === "Copy source link",
    );
    const destCopyBtn = Array.from(destSection?.querySelectorAll("button") ?? []).find(
      (btn) => btn.textContent === "Copy destination link",
    );

    expect(sourceCopyBtn).toBeDefined();
    expect(destCopyBtn).toBeDefined();

    const readCallsBefore = control.readTransactionMock.mock.calls.length;
    const fetchCallsBefore = control.fetchTransferByTxMock.mock.calls.length;

    await act(async () => {
      sourceCopyBtn?.click();
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/transfers/${TX_HASH}#${SOURCE_DETAILS_SECTION_ID}`,
    );
    expect(sourceSection?.querySelector('[role="status"]:last-of-type')?.textContent.trim()).toBe(
      "Copied",
    );

    await act(async () => {
      destCopyBtn?.click();
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith(
      `${window.location.origin}/transfers/${TX_HASH}#${DESTINATION_DETAILS_SECTION_ID}`,
    );

    // Copying never triggers any extra lookup or fetch.
    expect(control.readTransactionMock).toHaveBeenCalledTimes(readCallsBefore);
    expect(control.fetchTransferByTxMock).toHaveBeenCalledTimes(fetchCallsBefore);
  });
});
