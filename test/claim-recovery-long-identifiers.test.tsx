// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PendingClaim } from "../src/contracts";
import { TESTNET } from "../src/config/testnet";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const PHONE_WIDTH = 390;
const RECIPIENT = "GA".padEnd(56, "A");
const LONG_TOKEN = "C" + "A".repeat(55);
const MAX_U64 = 18446744073709551615n;

const control = vi.hoisted(() => ({
  wallet: { address: null as string | null, isConnected: false, isReady: false },
  readClaims: (): Promise<readonly unknown[]> => Promise.resolve([]),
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
  getClaims: () => control.readClaims(),
  resolveClaimSettlementCheckpoint: () => Promise.reject(new Error("Not used in this test.")),
  submitSettleClaim: () => Promise.reject(new Error("Signing is out of scope for this test.")),
  submitSettleClaims: () => Promise.reject(new Error("Signing is out of scope for this test.")),
}));

vi.mock("../src/contracts/checkpoint", () => ({
  acquireClaimSettlementLease: () => Promise.resolve({ release: () => undefined }),
  assertCheckpointStorage: () => undefined,
  claimSettlementIdentities: () => [],
  getClaimSettlementCheckpoint: () => null,
  saveClaimSettlementCheckpoint: () => undefined,
  useClaimSettlementCheckpoint: () => ({ checkpoint: null, blocked: null }),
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

function claim(id: bigint, token: string, amount: bigint): PendingClaim {
  return {
    id,
    recipient: RECIPIENT,
    token,
    amount,
    settled: false,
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

function cssRule(css: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  if (!match?.[1]) throw new Error(`No CSS rule found for ${selector}`);
  return match[1];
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

beforeEach(() => {
  Object.defineProperty(window, "innerWidth", { configurable: true, value: PHONE_WIDTH });
  control.wallet = { address: RECIPIENT, isConnected: true, isReady: true };
  control.readClaims = () =>
    Promise.resolve([
      claim(MAX_U64, TESTNET.token, 10000001n),
      claim(MAX_U64 - 1n, TESTNET.token, 10000000n),
      claim(9007199254740993n, LONG_TOKEN, 1n),
    ]);
});

afterEach(() => {
  document.body.innerHTML = "";
});

describe("claim recovery with maximum length identifiers at phone width", () => {
  it("keeps review, identifier inspection and status reachable for long claims", async () => {
    const visit = await mountPanel();
    await enterClaimNumbers(visit.container, `${MAX_U64}, ${MAX_U64 - 1n}, 9007199254740993`);
    await click(visit.container, "Review claims");
    await flush();

    const text = visit.container.textContent;
    for (const id of [MAX_U64, MAX_U64 - 1n, 9007199254740993n]) {
      expect(text).toContain(`Claim ${id} recipient:`);
    }

    const identifiers = [...visit.container.querySelectorAll("code[aria-label^='Full ']")].map(
      (node) => node.getAttribute("aria-label"),
    );
    expect(identifiers).toContain("Full claim recipient");
    expect(identifiers).toContain("Full claim token");
    expect(identifiers).toContain("Full verified router");
    expect(identifiers).toContain("Full router WASM hash");
    expect(text).toContain(LONG_TOKEN);

    expect(text.match(/Status: parked/g)).toHaveLength(3);
    expect(text).toContain("1.0000001 USDC");
    expect(text).toContain("Amount: 1 USDC");
    expect(text).toContain("1 base units of " + LONG_TOKEN);
    expect(
      [...visit.container.querySelectorAll("button")].filter(
        (candidate) => candidate.textContent === "Sign claim settlement",
      ),
    ).toHaveLength(3);
    await visit.unmount();
  });

  it("keeps every recovery rule wrappable and free of fixed widths", () => {
    const css = readFileSync(
      resolve(process.cwd(), "src/components/bridge/Bridge.module.css"),
      "utf8",
    );

    expect(cssRule(css, ".recoveryBody")).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(cssRule(css, ".recoveryBody")).toContain("min-width: 0");
    const bodyChildren = cssRule(css, ".recoveryBody > *");
    expect(bodyChildren).toContain("min-width: 0");
    expect(bodyChildren).toContain("overflow-wrap: anywhere");
    expect(cssRule(css, ".recoveryBody li")).toContain("min-width: 0");
    expect(cssRule(css, ".recoveryBody li p")).toContain("overflow-wrap: anywhere");
    expect(cssRule(css, ".address")).toContain("overflow-wrap: anywhere");
    expect(cssRule(css, ".claimCheckpoint")).toContain("grid-template-columns: minmax(0, 1fr)");
    expect(cssRule(css, ".error")).toContain("overflow-wrap: anywhere");

    for (const selector of [".recovery", ".recoveryBody", ".recoveryBody li", ".address"]) {
      expect(cssRule(css, selector)).not.toContain("white-space: nowrap");
      expect(cssRule(css, selector)).not.toMatch(/(?:^|;)\s*width:\s*\d+px/);
    }
  });
});
