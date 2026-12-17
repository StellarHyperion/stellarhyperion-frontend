// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as ApiModule from "../src/api";
import type { FormattedTransfer, TransfersResponse } from "../src/api";
import {
  buildTransferDetailHref,
  collectDeploymentOptions,
  validateTransferFilters,
} from "../src/lib/transfer-filters";
import { filterTransfers } from "../src/api/backend";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const ROUTER_A = "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2KM";
const ROUTER_B = "CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBR4G";
const REVISION_A = "1".repeat(64);
const REVISION_B = "2".repeat(64);

function makeTransfer(overrides: {
  id: string;
  txHash: string;
  router: string;
  revision: string;
  nonce: string;
}): FormattedTransfer {
  return {
    id: overrides.id,
    stage: "delivered",
    route: 0,
    origin: {
      chain: "stellar-testnet",
      nonce: overrides.nonce,
      sender: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
      token: "0x" + "1".repeat(40),
      router: overrides.router,
      revision: overrides.revision,
      symbol: "USDC",
      decimals: 7,
      grossAmount: "10000000",
      fee: "30000",
      netAmount: "9970000",
      block: "100",
      txHash: overrides.txHash,
      observedAt: "2026-12-16T12:00:00.000Z",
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
      deliveredAt: "2026-12-16T12:05:00.000Z",
    },
    rail: null,
    claim: null,
  };
}

const control = vi.hoisted(() => ({
  response: null as TransfersResponse | null,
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
    fetchTransfers: vi.fn(() => {
      if (!control.response) return Promise.reject(new Error("Missing mock response"));
      return Promise.resolve(control.response);
    }),
    reconcileTransfers: vi.fn(() => Promise.resolve([])),
  };
});

const { default: TransfersPage } = await import("../src/app/transfers/page");

describe("Activity deployment filter disambiguation (issue 338)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    window.history.replaceState(null, "", "/transfers");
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

  it("keeps canonical filters distinct when two deployments share the same visible label", () => {
    const first = makeTransfer({
      id: "tx-a",
      txHash: "a".repeat(64),
      router: ROUTER_A,
      revision: REVISION_A,
      nonce: "1",
    });
    const second = makeTransfer({
      id: "tx-b",
      txHash: "b".repeat(64),
      router: ROUTER_B,
      revision: REVISION_B,
      nonce: "1",
    });

    const options = collectDeploymentOptions([first, second]);
    expect(options).toHaveLength(2);
    expect(options[0]?.label).toBe(options[1]?.label);
    expect(options[0]?.value).not.toBe(options[1]?.value);
    expect(options[0]?.optionLabel).not.toBe(options[1]?.optionLabel);

    const filterA = validateTransferFilters({ deployment: options[0]?.value ?? "" });
    const filterB = validateTransferFilters({ deployment: options[1]?.value ?? "" });
    expect(filterA.filters.deployment).toBe(REVISION_A);
    expect(filterB.filters.deployment).toBe(REVISION_B);
    expect(filterTransfers([first, second], filterA.filters)).toEqual([first]);
    expect(filterTransfers([first, second], filterB.filters)).toEqual([second]);
    expect(buildTransferDetailHref(first.origin.txHash, filterA.filters)).not.toBe(
      buildTransferDetailHref(first.origin.txHash, filterB.filters),
    );
  });

  it("offers an unambiguous UI selector for two deployments with identical visible labels", async () => {
    const first = makeTransfer({
      id: "tx-a",
      txHash: "a".repeat(64),
      router: ROUTER_A,
      revision: REVISION_A,
      nonce: "1",
    });
    const second = makeTransfer({
      id: "tx-b",
      txHash: "b".repeat(64),
      router: ROUTER_B,
      revision: REVISION_B,
      nonce: "2",
    });

    control.response = {
      transfers: [first, second],
      limit: 20,
      offset: 0,
      count: 2,
      hasMore: false,
    };

    act(() => {
      root.render(<TransfersPage />);
    });
    for (let i = 0; i < 20; i++) {
      if (container.querySelector('select[aria-label="Choose observed deployment"]')) break;
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 10));
      });
    }

    const select = container.querySelector<HTMLSelectElement>(
      'select[aria-label="Choose observed deployment"]',
    );
    expect(select).not.toBeNull();
    const options = Array.from(select?.options ?? []).filter((opt) => opt.value !== "");
    expect(options).toHaveLength(2);
    expect(options[0]?.textContent).not.toBe(options[1]?.textContent);
    expect(options[0]?.value).toBe(REVISION_A);
    expect(options[1]?.value).toBe(REVISION_B);

    act(() => {
      if (!select) return;
      select.value = REVISION_B;
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });

    expect(window.location.search).toBe(`?deployment=${REVISION_B}`);
    expect(container.textContent).toContain("bbbbbbbbbb...bbbbbbbb");
    expect(container.textContent).not.toContain("aaaaaaaaaa...aaaaaaaa");
  });
});
