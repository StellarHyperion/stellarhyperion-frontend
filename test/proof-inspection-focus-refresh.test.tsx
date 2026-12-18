// @vitest-environment jsdom

import { act, Suspense, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "../src/api";
import type { FormattedTransfer, TransferActivityTransport } from "../src/api";
import type { TransactionResult } from "../src/contracts";
import type { TransferProof } from "../src/lib/transfer-proof";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const TX_HASH = "a".repeat(64);
const DEST_TX_HASH = "0x" + "1".repeat(64);
const COMMAND_ID_INITIAL = "0x" + "2".repeat(64);
const COMMAND_ID_UPDATED = "0x" + "3".repeat(64);
const BLOCK_HASH = "0x" + "4".repeat(64);

function makeTransfer(overrides: Partial<FormattedTransfer> = {}): FormattedTransfer {
  return {
    id: "7",
    stage: "delivering",
    route: 1,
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
      recipient: "0x" + "a".repeat(40),
      token: "0x" + "b".repeat(40),
      symbol: "USDC",
      decimals: 6,
      amount: "997000",
      delivered: false,
      block: "200",
      txHash: DEST_TX_HASH,
      deliveredAt: null,
    },
    rail: {
      status: "attested",
      railStatus: "attested",
      reference: COMMAND_ID_INITIAL,
      attestedAt: "2026-12-16T12:01:00.000Z",
      lastError: null,
    },
    claim: null,
    ...overrides,
  };
}

function makeProof(overrides: Partial<TransferProof> = {}): TransferProof {
  return {
    status: "candidate",
    commandId: COMMAND_ID_INITIAL,
    executionHash: DEST_TX_HASH,
    receiptBlock: "200",
    receiptBlockHash: BLOCK_HASH,
    mappingBlock: "200",
    mappingBlockHash: BLOCK_HASH,
    token: "0x" + "b".repeat(40),
    recipient: "0x" + "a".repeat(40),
    amount: "997000",
    revalidatedAt: "2026-12-16T12:02:00.000Z",
    checks: {
      sourceConfirmed: true,
      destinationReceiptSuccess: false,
      canonicalBlock: false,
      tokenMappingVerified: false,
      exactPaymentMatch: false,
    },
    ...overrides,
  };
}

const control = vi.hoisted(() => ({
  origin: null as TransactionResult | null,
  record: null as FormattedTransfer | null,
  proof: null as TransferProof | null,
  pollTask: null as ((signal: AbortSignal) => Promise<void>) | null,
  streamCallbacks: null as {
    onUpdate?: (next: FormattedTransfer) => void;
    onTransport?: (transport: TransferActivityTransport) => void;
  } | null,
}));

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
    subscribeTransferActivity: vi.fn(
      (
        _transferId: string,
        callbacks: {
          onUpdate?: (next: FormattedTransfer) => void;
          onTransport?: (transport: TransferActivityTransport) => void;
        },
      ) => {
        control.streamCallbacks = callbacks;
        queueMicrotask(() => {
          callbacks.onTransport?.("polling");
        });
        return () => undefined;
      },
    ),
  };
});

vi.mock("../src/api/backend", async (importOriginal) => {
  const actual = await importOriginal<typeof ApiModule>();
  return {
    ...actual,
    fetchTransferEvidence: vi.fn(() => {
      if (!control.proof) return Promise.reject(new Error("Missing proof fixture"));
      return Promise.resolve(control.proof);
    }),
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
        control.pollTask = task;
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

describe("Proof inspection focus preservation across detail refresh (issue 347)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    control.origin = { status: "confirmed", txHash: TX_HASH };
    control.record = makeTransfer();
    control.proof = makeProof();
    control.pollTask = null;
    control.streamCallbacks = null;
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

  function openProofDrawer(): HTMLDetailsElement {
    const details = Array.from(container.querySelectorAll("details")).find((el) =>
      el.textContent.includes("Inspect public proof references"),
    );
    if (!details) throw new Error("Proof drawer details element not found");
    act(() => {
      details.open = true;
      details.dispatchEvent(new Event("toggle"));
    });
    return details;
  }

  it("keeps the evidence drawer open and preserves focus on a copy control after a polling refresh with updated evidence", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    await renderDetailAndWait();
    const drawer = openProofDrawer();

    // Wait for initial candidate proof references to render.
    for (let i = 0; i < 30; i++) {
      if (drawer.querySelector('button[aria-label="Copy message / command"]')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }

    const commandCopyButton = drawer.querySelector<HTMLButtonElement>(
      'button[aria-label="Copy message / command"]',
    );
    if (!commandCopyButton) throw new Error("Expected copy control for message / command");
    expect(drawer.open).toBe(true);
    expect(drawer.textContent).toContain("Candidate evidence is unverified.");

    act(() => {
      commandCopyButton.focus();
    });
    expect(document.activeElement).toBe(commandCopyButton);

    // Prepare updated polling response with verified destination evidence.
    control.record = makeTransfer({
      stage: "delivered",
      destination: {
        ...makeTransfer().destination,
        delivered: true,
        deliveredAt: "2026-12-16T12:05:00.000Z",
      },
    });
    control.proof = makeProof({
      status: "verified",
      commandId: COMMAND_ID_UPDATED,
      revalidatedAt: "2026-12-16T12:05:30.000Z",
      checks: {
        sourceConfirmed: true,
        destinationReceiptSuccess: true,
        canonicalBlock: true,
        tokenMappingVerified: true,
        exactPaymentMatch: true,
      },
    });

    // Trigger a polling refresh while the copy button is focused.
    const pollTask = control.pollTask;
    if (!pollTask) throw new Error("Expected active polling task");
    await act(async () => {
      const controller = new AbortController();
      await pollTask(controller.signal);
    });

    for (let i = 0; i < 30; i++) {
      if (drawer.textContent.includes("passes all stored proof checks")) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }

    expect(drawer.open).toBe(true);
    expect(drawer.textContent).toContain(
      "The recorded destination payment passes all stored proof checks.",
    );
    expect(drawer.textContent).toContain(COMMAND_ID_UPDATED);

    // Focus must remain on the exact same copy control without closing the drawer.
    expect(document.activeElement).toBe(commandCopyButton);
    expect(commandCopyButton.isConnected).toBe(true);

    // Activating the still-focused copy button copies the refreshed value.
    await act(async () => {
      commandCopyButton.click();
      await Promise.resolve();
    });
    expect(writeText).toHaveBeenCalledWith(COMMAND_ID_UPDATED);
  });

  it("keeps the drawer open and preserves focus on the source transaction copy control across a live update", async () => {
    await renderDetailAndWait();
    const drawer = openProofDrawer();

    for (let i = 0; i < 30; i++) {
      if (drawer.querySelector('button[aria-label="Copy source transaction"]')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }

    const sourceCopyButton = drawer.querySelector<HTMLButtonElement>(
      'button[aria-label="Copy source transaction"]',
    );
    if (!sourceCopyButton) throw new Error("Expected copy control for source transaction");
    act(() => {
      sourceCopyButton.focus();
    });
    expect(document.activeElement).toBe(sourceCopyButton);

    const updatedRecord = makeTransfer({
      stage: "delivered",
      destination: {
        ...makeTransfer().destination,
        delivered: true,
        deliveredAt: "2026-12-16T12:06:00.000Z",
      },
    });
    control.proof = makeProof({
      status: "verified",
      checks: {
        sourceConfirmed: true,
        destinationReceiptSuccess: true,
        canonicalBlock: true,
        tokenMappingVerified: true,
        exactPaymentMatch: true,
      },
    });

    act(() => {
      control.streamCallbacks?.onUpdate?.(updatedRecord);
    });

    for (let i = 0; i < 30; i++) {
      if (drawer.textContent.includes("passes all stored proof checks")) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }

    expect(drawer.open).toBe(true);
    expect(document.activeElement).toBe(sourceCopyButton);
    expect(sourceCopyButton.isConnected).toBe(true);
  });
});
