// @vitest-environment jsdom

/**
 * Route-transition coverage for the claim recovery panel.
 *
 * Checking a signed source hash reads the network twice: once to reconcile the
 * hash itself and once to re-read the claims it names. Both reads can outlive the
 * panel that started them, because a visitor can navigate to another route and
 * come back while a read is still in flight. The panel therefore has to decide
 * what to do with a response that belongs to a visit nobody is looking at.
 *
 * These tests drive real deferred reads through a mounted panel, take the panel
 * off the screen while the read is pending, and then settle the read. The
 * requirements they pin down are:
 *
 * 1. a late response never announces a status,
 * 2. it never clears the saved checkpoint (that record is the only evidence that a
 *    signature is unresolved, so dropping it after the visitor left destroys
 *    recovery data they can never get back),
 * 3. it never rewrites the claims or the checkpoint of the claim that is on screen
 *    now, and
 * 4. a read that is still current still does reconcile, so the guard is not
 *    passing by accident.
 */

import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckpointRecoveryResult, PendingClaim } from "../src/contracts";
import type { ClaimSettlementCheckpoint } from "../src/contracts/checkpoint";
import { TESTNET } from "../src/config/testnet";

declare global {
  /**
   * React only flushes effects and state updates synchronously inside `act` when
   * this flag is set.
   */
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const RECIPIENT_A = "GA".padEnd(56, "A");
const RECIPIENT_B = "GB".padEnd(56, "B");
const LATE_MESSAGE = "Source hash confirmed on chain.";
const SECOND_MESSAGE = "Second claim settlement confirmed.";
const NO_STUB = "No stub was installed for this test.";
const SIGNING_SCOPE = "Signing is out of scope for the route-transition tests.";

/**
 * Mutable seam the mocked modules read from. `vi.hoisted` keeps it alive before
 * the module graph (and therefore the component) is imported.
 */
interface ClaimReadSeam {
  checkpoint: ClaimSettlementCheckpoint | null;
  blocked: string | null;
  resolve(
    saved: ClaimSettlementCheckpoint,
    signal?: AbortSignal,
  ): Promise<CheckpointRecoveryResult>;
  readClaims(ids: readonly bigint[]): Promise<readonly PendingClaim[]>;
  cleared: (ClaimSettlementCheckpoint | null)[];
}

const control: ClaimReadSeam = vi.hoisted(() => ({
  checkpoint: null,
  blocked: null,
  // The defaults fail loudly: a test that forgets to install its read must not look
  // like a test that read nothing.
  resolve: () => Promise.reject<CheckpointRecoveryResult>(new Error(NO_STUB)),
  readClaims: () => Promise.resolve<readonly PendingClaim[]>([]),
  cleared: [],
}));

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return {
    default: (props: { href: string; children?: ReactNode }) =>
      createElement("a", { href: props.href }, props.children),
  };
});

vi.mock("../src/api", () => ({
  fetchClaims: () => Promise.resolve({ claims: [] }),
}));

vi.mock("../src/contracts", () => ({
  batchClaimSettlementSupport: () => Promise.resolve(false),
  errorMessage: (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
  getClaims: (ids: readonly bigint[]) => control.readClaims(ids),
  resolveClaimSettlementCheckpoint: (saved: ClaimSettlementCheckpoint, signal?: AbortSignal) =>
    control.resolve(saved, signal),
  submitSettleClaim: () => Promise.reject(new Error(SIGNING_SCOPE)),
  submitSettleClaims: () => Promise.reject(new Error(SIGNING_SCOPE)),
}));

vi.mock("../src/contracts/checkpoint", () => ({
  acquireClaimSettlementLease: () =>
    Promise.resolve({
      release: () => {
        // Nothing is held in these tests, so there is nothing to give back.
      },
    }),
  assertCheckpointStorage: () => {
    // jsdom always has working storage, so the panel never enters the blocked path.
  },
  claimSettlementIdentities: (value: ClaimSettlementCheckpoint) => value.claims ?? [value],
  getClaimSettlementCheckpoint: () => control.checkpoint,
  saveClaimSettlementCheckpoint: (value: ClaimSettlementCheckpoint | null) => {
    control.cleared.push(value);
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
    address: null,
    isConnected: false,
    isReady: false,
    isConnecting: false,
    networkMismatch: null,
    connect: () => {
      // Connecting a wallet is not part of a read-only status refresh.
    },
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

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

type ClaimRead = ReturnType<typeof deferred<readonly PendingClaim[]>>;

function checkpoint(claimId: string, txHash: string, recipient: string): ClaimSettlementCheckpoint {
  return {
    claimId,
    recipient,
    token: TESTNET.token,
    amount: "10000001",
    router: TESTNET.router,
    account: recipient,
    txHash,
    chain: "stellar-testnet",
  };
}

function claim(id: bigint, recipient: string, settled: boolean): PendingClaim {
  return {
    id,
    recipient,
    token: TESTNET.token,
    amount: 10000001n,
    settled,
    sourceTxHash: null,
    sourceTransferId: null,
    eligibility: {
      status: "eligible",
      reason: "Recorded entitlement is withdrawable.",
      previewMethod: "preview_claim",
      trustline: "not-required",
    },
    custody: { status: "verified", routerBalance: 10000001n, reason: null },
    deployment: {
      chain: "stellar-testnet",
      router: TESTNET.router,
      networkPassphrase: TESTNET.networkPassphrase,
      wasmHash: "f".repeat(64),
      commit: "0".repeat(40),
      deployedLedger: 1,
    },
  };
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

function button(container: HTMLElement, label: string): HTMLButtonElement {
  const found = [...container.querySelectorAll("button")].find(
    (candidate) => candidate.textContent === label,
  );
  if (!(found instanceof HTMLButtonElement))
    throw new Error(`No button labelled "${label}" in: ${container.textContent}`);
  return found;
}

async function click(container: HTMLElement, label: string): Promise<void> {
  await act(async () => {
    button(container, label).click();

    await Promise.resolve();
  });
}

/** Let pending microtasks and the React work they schedule finish inside `act`. */
async function flush(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
  });
}

function reset(): void {
  control.checkpoint = null;
  control.blocked = null;
  control.cleared = [];
  control.resolve = () => Promise.reject(new Error(NO_STUB));
  control.readClaims = () => Promise.resolve([]);
}

/** A claim read that is deferred per claim number, so each visit settles its own. */
function deferredReads() {
  const reads = new Map<string, ClaimRead>();
  const readClaims = (ids: readonly bigint[]) => {
    const read = deferred<readonly PendingClaim[]>();
    reads.set(ids.map(String).join(","), read);
    return read.promise;
  };
  return { reads, readClaims };
}

async function settle<T>(read: { resolve: (value: T) => void }, value: T): Promise<void> {
  await act(async () => {
    read.resolve(value);
    // One microtask turn is enough for the awaited read to resume inside `act`.
    await Promise.resolve();
  });
  await flush();
}

beforeEach(reset);

afterEach(() => {
  document.body.innerHTML = "";
});

describe("claim recovery across a route transition", () => {
  it("does not clear the checkpoint when the status read settles after the panel is left", async () => {
    const saved = checkpoint("11", "1".repeat(64), RECIPIENT_A);
    control.checkpoint = saved;
    const statusRead = deferred<CheckpointRecoveryResult>();
    control.resolve = () => statusRead.promise;

    const visit = await mountPanel();
    expect(visit.container.textContent).toContain(`Signed source hash: ${saved.txHash}`);

    await click(visit.container, "settlementCheck");
    expect(button(visit.container, "settlementChecking").disabled).toBe(true);

    // The visitor leaves the route while the read is still pending.
    await visit.unmount();
    await settle(statusRead, { status: "confirmed", source: "rpc", message: LATE_MESSAGE });
    await flush();

    // A confirmed outcome would normally clear the record. It must not, because
    // nothing on screen asked for that answer any more.
    expect(control.cleared).toEqual([]);
    expect(control.checkpoint).toBe(saved);

    // Coming back finds the unresolved record, and no announcement from the visit
    // that already ended.
    const again = await mountPanel();
    expect(again.container.textContent).toContain("Settlement is unresolved.");
    expect(again.container.textContent).toContain(`Signed source hash: ${saved.txHash}`);
    expect(again.container.textContent).not.toContain(LATE_MESSAGE);
    expect(again.container.textContent).not.toContain("Settlement confirmed: view transaction");
    await again.unmount();
  });

  it("keeps the claim on screen untouched when the previous visit's read settles", async () => {
    const first = checkpoint("21", "2".repeat(64), RECIPIENT_A);
    control.checkpoint = first;
    const lateStatus = deferred<CheckpointRecoveryResult>();
    const { reads, readClaims } = deferredReads();
    control.resolve = () => lateStatus.promise;
    control.readClaims = readClaims;

    const firstVisit = await mountPanel();
    await click(firstVisit.container, "settlementCheck");
    expect(button(firstVisit.container, "settlementChecking").disabled).toBe(true);
    await firstVisit.unmount();

    // A different signed claim is now the one on screen, with its own read.
    const second = checkpoint("22", "3".repeat(64), RECIPIENT_B);
    control.checkpoint = second;
    const secondStatus = deferred<CheckpointRecoveryResult>();
    control.resolve = () => secondStatus.promise;

    const secondVisit = await mountPanel();
    expect(secondVisit.container.textContent).toContain(`Signed source hash: ${second.txHash}`);
    await click(secondVisit.container, "settlementCheck");
    expect(button(secondVisit.container, "settlementChecking").disabled).toBe(true);

    // The abandoned visit settles late, including its follow-up claim read. Its
    // result is confirmed, so a missing guard would clear the wrong checkpoint and
    // print the wrong status over the claim that is on screen. With the guard the
    // abandoned visit never even starts that read.
    await settle(lateStatus, { status: "confirmed", source: "rpc", message: LATE_MESSAGE });
    await flush();
    await act(async () => {
      reads.get("21")?.resolve([claim(21n, RECIPIENT_A, true)]);

      await Promise.resolve();
    });
    await flush();

    expect(control.cleared).toEqual([]);
    expect(control.checkpoint).toBe(second);
    expect(secondVisit.container.textContent).toContain(`Signed source hash: ${second.txHash}`);
    expect(secondVisit.container.textContent).toContain("Claim 22: 10000001 base units");
    expect(secondVisit.container.textContent).not.toContain(LATE_MESSAGE);
    expect(secondVisit.container.textContent).not.toContain(
      "Settlement confirmed: view transaction",
    );
    // The claim on screen is still waiting for its own answer, not the stale one.
    expect(button(secondVisit.container, "settlementChecking").disabled).toBe(true);

    // Its own read still reconciles normally.
    await settle(secondStatus, { status: "confirmed", source: "rpc", message: SECOND_MESSAGE });
    await flush();
    await act(async () => {
      reads.get("22")?.resolve([claim(22n, RECIPIENT_B, true)]);

      await Promise.resolve();
    });
    await flush();

    expect(secondVisit.container.textContent).toContain(SECOND_MESSAGE);
    expect(secondVisit.container.textContent).toContain("Settlement confirmed: view transaction");
    expect(secondVisit.container.textContent).toContain("Status: settled on chain");
    expect(control.cleared).toEqual([null]);
    await secondVisit.unmount();
  });

  it("reconciles a read that is still current", async () => {
    const saved = checkpoint("31", "4".repeat(64), RECIPIENT_A);
    control.checkpoint = saved;
    const statusRead = deferred<CheckpointRecoveryResult>();
    control.resolve = () => statusRead.promise;
    control.readClaims = () => Promise.resolve([claim(31n, RECIPIENT_A, true)]);

    const visit = await mountPanel();
    await click(visit.container, "settlementCheck");

    await settle(statusRead, { status: "confirmed", source: "horizon", message: LATE_MESSAGE });
    await flush();

    expect(visit.container.textContent).toContain(LATE_MESSAGE);
    expect(visit.container.textContent).toContain("Settlement confirmed: view transaction");
    expect(visit.container.textContent).not.toContain("Settlement is unresolved.");
    expect(control.cleared).toEqual([null]);
    await visit.unmount();
  });
});
