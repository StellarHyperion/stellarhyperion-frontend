// @vitest-environment jsdom

/**
 * Accessible claim selection and deployment context.
 *
 * The review action decides what a visitor may settle, so its accessible description has to
 * carry both the selection count and the reason it is unavailable. The batch action has to say
 * how many of the reviewed claims will actually be settled when only some are eligible. And the
 * panel has to show the deployment that is active now next to the actions, with the existing
 * inspected identity behind a disclosure, so a historical claim is not mistaken for the current
 * deployment.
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
const SIGNING_SCOPE = "Signing is out of scope for these accessibility tests.";

interface ClaimSeam {
  checkpoint: ClaimSettlementCheckpoint | null;
  blocked: string | null;
  claims: PendingClaim[];
  fetched: { claimId: string }[];
  batch: boolean;
  readCalls: string[][];
}

const control: ClaimSeam = vi.hoisted(() => ({
  checkpoint: null,
  blocked: null,
  claims: [],
  fetched: [],
  batch: true,
  readCalls: [],
}));

vi.mock("next/link", async () => {
  const { createElement } = await import("react");
  return {
    default: (props: { href: string; children?: ReactNode }) =>
      createElement("a", { href: props.href }, props.children),
  };
});

vi.mock("../src/api", () => ({
  fetchClaims: () => Promise.resolve({ claims: control.fetched }),
}));

vi.mock("../src/contracts", () => ({
  batchClaimSettlementSupport: () => Promise.resolve(control.batch),
  errorMessage: (cause: unknown) => (cause instanceof Error ? cause.message : String(cause)),
  getClaims: (ids: readonly bigint[]) => {
    control.readCalls.push(ids.map(String));
    return Promise.resolve(control.claims.filter((claim) => ids.includes(claim.id)));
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

function claim(id: bigint, settled: boolean, wasmHash = STELLAR_DEPLOYMENT.wasmHash): PendingClaim {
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
      wasmHash,
      commit: "0".repeat(40),
      deployedLedger: 1,
    },
  };
}

function checkpoint(txHash: string, deploymentHash: string): ClaimSettlementCheckpoint {
  return {
    claimId: "11",
    recipient: RECIPIENT,
    token: TESTNET.token,
    amount: "10000001",
    router: TESTNET.router,
    account: RECIPIENT,
    txHash,
    chain: "stellar-testnet",
    deploymentHash,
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

async function flush(): Promise<void> {
  await act(async () => {
    for (let turn = 0; turn < 8; turn += 1) await Promise.resolve();
  });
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

function describedBy(container: HTMLElement, element: HTMLElement): string {
  const id = element.getAttribute("aria-describedby");
  if (!id) throw new Error("The control has no accessible description.");
  const target = container.querySelector(`#${id}`);
  if (!target) throw new Error(`No description element with id ${id}.`);
  return target.textContent;
}

beforeEach(() => {
  control.checkpoint = null;
  control.blocked = null;
  control.claims = [];
  control.fetched = [];
  control.batch = true;
  control.readCalls = [];
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("claim selection count and review availability", () => {
  it("describes the selection count and why review is unavailable", async () => {
    const visit = await mountPanel();
    const input = visit.container.querySelector("#claim-id");
    if (!(input instanceof HTMLInputElement)) throw new Error("Missing claim number input.");
    const review = button(visit.container, "Review claims");

    expect(review.disabled).toBe(true);
    expect(review.getAttribute("aria-describedby")).toBe("claim-review-help");
    expect(input.getAttribute("aria-describedby")).toBe("claim-review-help");
    expect(describedBy(visit.container, review)).toContain("0 claim numbers selected.");
    expect(describedBy(visit.container, review)).toContain(
      "enter claim numbers separated by commas or spaces",
    );

    await type(input, "1, 2");
    expect(review.disabled).toBe(false);
    expect(describedBy(visit.container, review)).toContain("2 claim numbers selected.");
    expect(describedBy(visit.container, review)).toContain("Review claims is available.");
    await visit.unmount();
  });

  it("counts only eligible claims and describes a partial batch selection", async () => {
    control.claims = [claim(1n, false), claim(2n, true)];
    const visit = await mountPanel();
    const input = visit.container.querySelector("#claim-id");
    if (!(input instanceof HTMLInputElement)) throw new Error("Missing claim number input.");

    await type(input, "1, 2");
    await click(visit.container, "Review claims");

    expect(describedBy(visit.container, button(visit.container, "Review claims"))).toContain(
      "2 claims reviewed, 1 eligible to settle.",
    );
    const batch = button(visit.container, "Sign batch settlement");
    expect(batch.getAttribute("aria-describedby")).toBe("claim-batch-help");
    expect(describedBy(visit.container, batch)).toContain(
      "1 of 2 reviewed claims will be settled.",
    );
    expect(describedBy(visit.container, batch)).toContain("Batch settlement is available.");
    expect(visit.container.textContent).toContain("Status: settled on chain");
    await visit.unmount();
  });

  it("updates the selection count after a fresh claim load", async () => {
    control.fetched = [{ claimId: "1" }, { claimId: "2" }, { claimId: "3" }];
    control.claims = [claim(1n, false), claim(2n, false), claim(3n, false)];
    const visit = await mountPanel();

    await click(visit.container, "Load parked claims");

    const input = visit.container.querySelector("#claim-id");
    if (!(input instanceof HTMLInputElement)) throw new Error("Missing claim number input.");
    expect(input.value).toBe("1, 2, 3");
    expect(describedBy(visit.container, button(visit.container, "Review claims"))).toContain(
      "3 claims reviewed, 3 eligible to settle.",
    );
    expect(
      describedBy(visit.container, button(visit.container, "Sign batch settlement")),
    ).toContain("3 of 3 reviewed claims will be settled.");
    await visit.unmount();
  });
});

describe("current claim deployment beside the actions", () => {
  it("shows the active network and deployment with the inspected identity", async () => {
    const visit = await mountPanel();
    const text = visit.container.textContent;
    const short = (value: string) =>
      value.length > 12 ? `${value.slice(0, 6)}...${value.slice(-4)}` : value;
    expect(text).toContain(
      `Current deployment: Stellar Testnet, router ${short(TESTNET.router)}, revision ${short(STELLAR_DEPLOYMENT.commit)}.`,
    );

    const disclosure = [...visit.container.querySelectorAll("details")].find(
      (details) =>
        details.querySelector("summary")?.textContent === "Inspect the current claim deployment",
    );
    if (!disclosure) throw new Error("Missing current deployment disclosure.");
    expect(disclosure.textContent).toContain(TESTNET.router);
    expect(disclosure.textContent).toContain(STELLAR_DEPLOYMENT.wasmHash);
    expect(disclosure.textContent).toContain(`Revision ${STELLAR_DEPLOYMENT.commit}`);
    await visit.unmount();
  });

  it("marks a saved claim whose deployment differs as historical", async () => {
    control.checkpoint = checkpoint("1".repeat(64), "b".repeat(64));
    const visit = await mountPanel();
    const text = visit.container.textContent;
    expect(text).toContain("Saved claim deployment:");
    expect(text).toContain("It is historical and differs from the current deployment.");
    expect(text).toContain("Inspect the current claim deployment");
    await visit.unmount();
  });

  it("confirms when a saved claim and a reviewed claim match the current deployment", async () => {
    control.checkpoint = checkpoint("2".repeat(64), STELLAR_DEPLOYMENT.wasmHash);
    control.claims = [claim(1n, false)];
    const visit = await mountPanel();
    expect(visit.container.textContent).toContain("It matches the current deployment.");

    const input = visit.container.querySelector("#claim-id");
    if (!(input instanceof HTMLInputElement)) throw new Error("Missing claim number input.");
    await type(input, "1");
    await click(visit.container, "Review claims");
    expect(visit.container.textContent).toContain(
      "This claim matches the current deployment above.",
    );
    await visit.unmount();
  });

  it("marks a reviewed claim from another deployment as historical", async () => {
    control.claims = [claim(1n, false, "c".repeat(64))];
    const visit = await mountPanel();
    const input = visit.container.querySelector("#claim-id");
    if (!(input instanceof HTMLInputElement)) throw new Error("Missing claim number input.");
    await type(input, "1");
    await click(visit.container, "Review claims");
    expect(visit.container.textContent).toContain(
      "This claim was verified against a different deployment.",
    );
    await visit.unmount();
  });
});
