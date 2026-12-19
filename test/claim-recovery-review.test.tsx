// @vitest-environment jsdom

import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CheckpointRecoveryResult, PendingClaim } from "../src/contracts";
import type { ClaimSettlementCheckpoint } from "../src/contracts/checkpoint";
import { TESTNET } from "../src/config/testnet";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const RECIPIENT = "GA".padEnd(56, "A");
const OTHER_TOKEN = "C" + "A".repeat(55);
const NO_STUB = "No stub was installed for this test.";

interface ClaimReadSeam {
  checkpoint: ClaimSettlementCheckpoint | null;
  blocked: string | null;
  wallet: { address: string | null; isConnected: boolean; isReady: boolean };
  resolve(saved: ClaimSettlementCheckpoint): Promise<CheckpointRecoveryResult>;
  readClaims(ids: readonly bigint[]): Promise<readonly PendingClaim[]>;
}

const control: ClaimReadSeam = vi.hoisted(() => ({
  checkpoint: null,
  blocked: null,
  wallet: { address: null, isConnected: false, isReady: false },
  resolve: () => Promise.reject(new Error("No stub was installed for this test.")),
  readClaims: () => Promise.resolve([]),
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
  resolveClaimSettlementCheckpoint: (saved: ClaimSettlementCheckpoint) => control.resolve(saved),
  submitSettleClaim: () => Promise.reject(new Error("Signing is out of scope for this test.")),
  submitSettleClaims: () => Promise.reject(new Error("Signing is out of scope for this test.")),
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
    ...control.wallet,
    isConnecting: false,
    networkMismatch: null,
    connect: () => undefined,
    signTransaction: () => Promise.reject(new Error("Signing is out of scope for this test.")),
  }),
}));

vi.mock("../src/components/bridge/AssetPicker", async () => {
  const { createElement } = await import("react");
  return {
    CopyableAddress: (props: { value: string; label: string }) =>
      createElement("code", { "aria-label": `Full ${props.label}` }, props.value),
  };
});

vi.mock("../src/components/bridge/ApprovalDetails", () => ({ ApprovalDetails: () => null }));

const { ClaimRecovery } = await import("../src/components/bridge/ClaimRecovery");

function claim(id: bigint, token: string, amount: bigint, settled = false): PendingClaim {
  return {
    id,
    recipient: RECIPIENT,
    token,
    amount,
    settled,
    sourceTxHash: null,
    sourceTransferId: null,
    eligibility: {
      status: "eligible",
      reason: "Recorded entitlement is withdrawable.",
      previewMethod: "preview_claim",
      trustline: "not-required",
    },
    custody: { status: "verified", routerBalance: amount, reason: null },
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

function checkpoint(claimId: string, txHash: string): ClaimSettlementCheckpoint {
  return {
    claimId,
    recipient: RECIPIENT,
    token: TESTNET.token,
    amount: "10000001",
    router: TESTNET.router,
    account: RECIPIENT,
    txHash,
    chain: "stellar-testnet",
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

async function enterClaimNumbers(container: HTMLElement, value: string): Promise<void> {
  const input = container.querySelector("#claim-id");
  if (!(input instanceof HTMLInputElement)) throw new Error("Claim number input is missing.");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await Promise.resolve();
  });
}

async function flush(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
  });
}

function alerts(container: HTMLElement): string[] {
  return [...container.querySelectorAll('[role="alert"]')].map((node) => node.textContent);
}

beforeEach(() => {
  control.checkpoint = null;
  control.blocked = null;
  control.wallet = { address: null, isConnected: false, isReady: false };
  control.resolve = () => Promise.reject(new Error(NO_STUB));
  control.readClaims = () => Promise.resolve([]);
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("claim review summary by token identity", () => {
  it("groups claims by token address and leaves eligible settlement actions in place", async () => {
    control.wallet = { address: RECIPIENT, isConnected: true, isReady: true };
    control.readClaims = () =>
      Promise.resolve([claim(11n, TESTNET.token, 10000001n), claim(12n, OTHER_TOKEN, 10000001n)]);

    const visit = await mountPanel();
    await enterClaimNumbers(visit.container, "11, 12");
    await click(visit.container, "Review claims");
    await flush();

    const summary = [...visit.container.querySelectorAll("section")].find((section) =>
      section.textContent.includes("Claim review summary"),
    );
    if (!summary) throw new Error("Claim review summary did not render.");
    expect(summary.textContent).toContain(TESTNET.token);
    expect(summary.textContent).toContain(OTHER_TOKEN);
    expect(summary.textContent).toContain("1 claim: 11");
    expect(summary.textContent).toContain("1 claim: 12");
    expect(summary.textContent.match(/1 parked, 0 settled on chain\./g)).toHaveLength(2);

    expect(visit.container.textContent).toContain("Claim 11 recipient");
    expect(visit.container.textContent).toContain("Claim 12 recipient");
    expect(
      [...visit.container.querySelectorAll("button")].filter(
        (candidate) => candidate.textContent === "Sign claim settlement",
      ),
    ).toHaveLength(2);
    await visit.unmount();
  });

  it("states an empty review without inventing a token group", async () => {
    control.readClaims = () => Promise.resolve([]);

    const visit = await mountPanel();
    await enterClaimNumbers(visit.container, "99");
    await click(visit.container, "Review claims");
    await flush();

    expect(visit.container.textContent).toContain(
      "Reviewed 0 claims from the current router state.",
    );
    expect(visit.container.textContent).toContain("No claim records to summarize.");
    expect(visit.container.textContent).not.toContain("Claim review grouped by token");
    await visit.unmount();
  });
});

describe("claim error messages stay with their action", () => {
  it("keeps earlier reviewed claims when a later review fails", async () => {
    control.readClaims = () => Promise.resolve([claim(11n, TESTNET.token, 10000001n)]);

    const visit = await mountPanel();
    await enterClaimNumbers(visit.container, "11");
    await click(visit.container, "Review claims");
    await flush();
    expect(visit.container.textContent).toContain(
      "Reviewed 1 claim from the current router state.",
    );

    control.readClaims = () => Promise.reject(new Error("RPC offline"));
    await click(visit.container, "Review claims");
    await flush();

    const messages = alerts(visit.container);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain("Claim review failed: RPC offline");
    expect(messages[0]).not.toContain("Parked claim lookup failed");
    expect(visit.container.textContent).toContain("Claim 11 recipient");
    expect(visit.container.textContent).toContain(
      "Reviewed 1 claim from the current router state.",
    );
    expect(visit.container.textContent).toContain("Status: parked");
    await visit.unmount();
  });

  it("shows an approval preparation failure beside the claim that triggered it", async () => {
    control.wallet = { address: RECIPIENT, isConnected: true, isReady: true };
    let reads = 0;
    control.readClaims = () => {
      reads += 1;
      return reads === 1
        ? Promise.resolve([claim(11n, TESTNET.token, 10000001n)])
        : Promise.reject(new Error("Router re-read failed."));
    };

    const visit = await mountPanel();
    await enterClaimNumbers(visit.container, "11");
    await click(visit.container, "Review claims");
    await flush();

    await click(visit.container, "Sign claim settlement");
    await flush();

    const settleButton = button(visit.container, "Sign claim settlement");
    const card = settleButton.closest("li");
    if (!card) throw new Error("Settlement action is not inside a claim card.");
    expect(card.textContent).toContain("Claim 11 settlement error: Router re-read failed.");
    expect(visit.container.textContent).toContain("Claim 11 recipient");
    expect(visit.container.textContent).toContain(
      "Reviewed 1 claim from the current router state.",
    );
    expect(alerts(visit.container).some((text) => text.includes("Claim review failed"))).toBe(
      false,
    );
    await visit.unmount();
  });

  it("shows a settlement status failure beside the saved checkpoint", async () => {
    const saved = checkpoint("11", "1".repeat(64));
    control.checkpoint = saved;
    control.resolve = () => Promise.reject(new Error("RPC offline"));

    const visit = await mountPanel();
    expect(visit.container.textContent).toContain(`Signed source hash: ${saved.txHash}`);
    await click(visit.container, "settlementCheck");
    await flush();

    const alert = [...visit.container.querySelectorAll('[role="alert"]')].find((node) =>
      node.textContent.includes("Settlement status check failed: RPC offline"),
    );
    if (!alert) throw new Error("Settlement status failure was not announced.");
    const block = alert.closest("div");
    expect(block?.textContent).toContain(`Signed source hash: ${saved.txHash}`);
    expect(block?.textContent).toContain("Claim 11: 10000001 base units");
    expect(alerts(visit.container).some((text) => text.includes("Claim review failed"))).toBe(
      false,
    );
    await visit.unmount();
  });
});
