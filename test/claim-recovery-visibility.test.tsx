// @vitest-environment jsdom

/**
 * Claim state after a tab returns from suspension.
 *
 * A hidden tab can outlive the claim evidence it shows. When the tab becomes visible again the
 * panel has to read the claims it is displaying before it offers an approval action. A fresh
 * read that changes the claim must remove the action, a fresh read that keeps it eligible may
 * offer the action again, and a failed read must keep the action unavailable until a read
 * succeeds.
 */

import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckpointRecoveryResult, PendingClaim } from "../src/contracts";
import type { ClaimSettlementCheckpoint } from "../src/contracts/checkpoint";
import { STELLAR_DEPLOYMENT, TESTNET } from "../src/config/testnet";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const RECIPIENT = "GA".padEnd(56, "A");
const SIGNING_SCOPE = "Signing is out of scope for the visibility refresh tests.";

interface VisibilitySeam {
  checkpoint: ClaimSettlementCheckpoint | null;
  blocked: string | null;
  readClaims: (ids: readonly bigint[]) => Promise<readonly PendingClaim[]>;
  readCalls: string[][];
}

const control: VisibilitySeam = vi.hoisted(() => ({
  checkpoint: null,
  blocked: null,
  readClaims: () => Promise.resolve<readonly PendingClaim[]>([]),
  readCalls: [],
}));

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return {
    default: (props: { href: string; children?: ReactNode }) =>
      createElement("a", { href: props.href }, props.children),
  };
});

vi.mock("../src/api", () => ({ fetchClaims: () => Promise.resolve({ claims: [] }) }));

vi.mock("../src/contracts", () => ({
  batchClaimSettlementSupport: () => Promise.resolve(false),
  errorMessage: (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
  getClaims: (ids: readonly bigint[]) => {
    control.readCalls.push(ids.map(String));
    return control.readClaims(ids);
  },
  resolveClaimSettlementCheckpoint: () =>
    Promise.resolve<CheckpointRecoveryResult>({ status: "unknown", source: "rpc", message: "" }),
  submitSettleClaim: () => Promise.reject(new Error(SIGNING_SCOPE)),
  submitSettleClaims: () => Promise.reject(new Error(SIGNING_SCOPE)),
}));

vi.mock("../src/contracts/checkpoint", () => ({
  acquireClaimSettlementLease: () => Promise.resolve({ release: () => undefined }),
  assertCheckpointStorage: () => undefined,
  claimSettlementIdentities: (value: ClaimSettlementCheckpoint) => value.claims ?? [value],
  getClaimSettlementCheckpoint: () => control.checkpoint,
  saveClaimSettlementCheckpoint: (value: ClaimSettlementCheckpoint | null) => {
    control.checkpoint = value;
  },
  useClaimSettlementCheckpoint: () => ({
    checkpoint: control.checkpoint,
    blocked: control.blocked,
  }),
  useTransferCheckpoint: () => null,
}));

vi.mock("../src/lib/runtime-capabilities-context", () => ({
  useMessages: () => (key: string) => key,
  useTranslations: () => ({}),
  useRuntimeCapabilities: () => ({}),
}));

vi.mock("../src/wallets", () => ({
  useStellarWallet: () => ({
    address: RECIPIENT,
    isConnected: true,
    isReady: true,
    isConnecting: false,
    networkMismatch: null,
    connect: () => undefined,
    signTransaction: () => Promise.reject(new Error(SIGNING_SCOPE)),
  }),
}));

vi.mock("../src/components/bridge/AssetPicker", async () => {
  const { createElement } = await import("react");
  return {
    CopyableAddress: (props: { value: string }) => createElement("span", null, props.value),
  };
});

vi.mock("../src/components/bridge/ApprovalDetails", () => ({ ApprovalDetails: () => null }));

const { ClaimRecovery } = await import("../src/components/bridge/ClaimRecovery");

function claim(id: bigint, settled: boolean): PendingClaim {
  return {
    id,
    recipient: RECIPIENT,
    token: TESTNET.token,
    amount: 10_000_001n,
    settled,
    sourceTxHash: null,
    sourceTransferId: null,
    eligibility: {
      status: "eligible",
      reason: "Recorded entitlement is withdrawable.",
      previewMethod: "preview_claim",
      trustline: "not-required",
    },
    custody: { status: "verified", routerBalance: 10_000_001n, reason: null },
    deployment: {
      chain: "stellar-testnet",
      router: TESTNET.router,
      networkPassphrase: TESTNET.networkPassphrase,
      wasmHash: STELLAR_DEPLOYMENT.wasmHash,
      commit: "0".repeat(40),
      deployedLedger: 1,
    },
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (cause: unknown) => void;
  const promise = new Promise<T>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, resolve, reject };
}

async function mountPanel() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<ClaimRecovery />);
    await Promise.resolve();
  });
  return {
    container,
    async unmount() {
      await act(async () => {
        root.unmount();
        await Promise.resolve();
      });
      container.remove();
    },
  };
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
  });
}

function queryButton(container: HTMLElement, label: string): HTMLButtonElement | undefined {
  const found = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label,
  );
  return found instanceof HTMLButtonElement ? found : undefined;
}

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = queryButton(container, label);
  if (!found) throw new Error(`No button labelled "${label}" in: ${container.textContent}`);
  return found;
}

async function click(container: HTMLElement, label: string): Promise<void> {
  await act(async () => {
    button(container, label).click();
    await Promise.resolve();
  });
  await flush();
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.bind(
    input,
  );
  if (!setValue) throw new Error("The test DOM has no input value setter.");
  await act(async () => {
    setValue(value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
  });
}

async function settle<T>(read: { resolve: (value: T) => void }, value: T): Promise<void> {
  await act(async () => {
    read.resolve(value);
    await Promise.resolve();
  });
  await flush();
}

let visibility: DocumentVisibilityState = "visible";

function setVisibility(next: DocumentVisibilityState): void {
  visibility = next;
  document.dispatchEvent(new Event("visibilitychange"));
}

async function reviewOneClaim(): Promise<{
  container: HTMLElement;
  unmount: () => Promise<void>;
}> {
  const visit = await mountPanel();
  const input = visit.container.querySelector("#claim-id");
  if (!(input instanceof HTMLInputElement)) throw new Error("Missing claim number input.");
  await type(input, "1");
  await click(visit.container, "Review claims");
  return visit;
}

beforeEach(() => {
  control.checkpoint = null;
  control.blocked = null;
  control.readClaims = () => Promise.resolve<readonly PendingClaim[]>([]);
  control.readCalls = [];
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("claim state refresh after a tab returns", () => {
  it("withholds approval until the fresh read completes and applies its result", async () => {
    const refresh = deferred<readonly PendingClaim[]>();
    let reviewed = false;
    control.readClaims = () => {
      if (!reviewed) {
        reviewed = true;
        return Promise.resolve([claim(1n, false)] as readonly PendingClaim[]);
      }
      return refresh.promise;
    };
    const visit = await reviewOneClaim();
    expect(queryButton(visit.container, "Sign claim settlement")).toBeTruthy();

    setVisibility("hidden");
    setVisibility("visible");
    await flush();

    expect(visit.container.textContent).toContain(
      "Refreshing claim state after returning to this tab.",
    );
    expect(queryButton(visit.container, "Sign claim settlement")).toBeUndefined();
    expect(control.readCalls.at(-1)).toEqual(["1"]);

    await settle(refresh, [claim(1n, true)]);
    expect(visit.container.textContent).toContain("Status: settled on chain");
    expect(visit.container.textContent).not.toContain("Refreshing claim state");
    expect(queryButton(visit.container, "Sign claim settlement")).toBeUndefined();
    await visit.unmount();
  });

  it("offers approval again when the fresh read keeps the claim eligible", async () => {
    const refresh = deferred<readonly PendingClaim[]>();
    let reviewed = false;
    control.readClaims = () => {
      if (!reviewed) {
        reviewed = true;
        return Promise.resolve([claim(2n, false)] as readonly PendingClaim[]);
      }
      return refresh.promise;
    };
    const visit = await reviewOneClaim();
    expect(queryButton(visit.container, "Sign claim settlement")).toBeTruthy();

    setVisibility("visible");
    await flush();
    expect(queryButton(visit.container, "Sign claim settlement")).toBeUndefined();

    await settle(refresh, [claim(2n, false)]);
    expect(visit.container.textContent).toContain("Status: parked");
    expect(queryButton(visit.container, "Sign claim settlement")).toBeTruthy();
    await visit.unmount();
  });

  it("keeps approval unavailable after a failed read until a retry succeeds", async () => {
    const failed = deferred<readonly PendingClaim[]>();
    const retried = deferred<readonly PendingClaim[]>();
    let reads = 0;
    control.readClaims = () => {
      reads += 1;
      if (reads === 1) return Promise.resolve([claim(3n, false)] as readonly PendingClaim[]);
      return reads === 2 ? failed.promise : retried.promise;
    };
    const visit = await reviewOneClaim();

    setVisibility("visible");
    await flush();
    await act(async () => {
      failed.reject(new Error("Claim read unavailable."));
      await Promise.resolve();
    });
    await flush();

    expect(visit.container.textContent).toContain(
      "Claim state could not be refreshed after returning to this tab.",
    );
    expect(queryButton(visit.container, "Sign claim settlement")).toBeUndefined();

    await click(visit.container, "Refresh claim state");
    expect(queryButton(visit.container, "Sign claim settlement")).toBeUndefined();
    await settle(retried, [claim(3n, false)]);
    expect(queryButton(visit.container, "Sign claim settlement")).toBeTruthy();
    await visit.unmount();
  });
});
