// @vitest-environment jsdom

import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { Keypair } from "@stellar/stellar-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { SourceAssetPicker } from "../src/components/bridge/AssetPicker";
import type { SourceAsset } from "../src/contracts/assets";
import { stellarAsset, USDC } from "../src/contracts/assets";
import {
  createReviewedIntentSnapshot,
  reviewedIntentMatches,
  type ReviewedIntentSnapshot,
} from "../src/contracts/stellar";
import { TESTNET } from "../src/config/testnet";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const issuerA = Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(11)).publicKey();
const issuerB = Keypair.fromRawEd25519Seed(new Uint8Array(32).fill(22)).publicKey();

const assetA: SourceAsset = {
  id: `USD:${issuerA}`,
  code: "USD",
  issuer: issuerA,
  verification: "wallet-trustline",
  trustline: "present",
  balance: "10.0000000",
  sellingLiabilities: "0.0000000",
  available: "10.0000000",
};
const assetB: SourceAsset = {
  id: `USD:${issuerB}`,
  code: "USD",
  issuer: issuerB,
  verification: "wallet-trustline",
  trustline: "present",
  balance: "25.0000000",
  sellingLiabilities: "5.0000000",
  available: "20.0000000",
};

function reviewedIntentFor(asset: SourceAsset): ReviewedIntentSnapshot {
  return createReviewedIntentSnapshot({
    account: TESTNET.reader,
    asset: { id: asset.id, code: asset.code, issuer: asset.issuer },
    destination: "sepolia",
    route: 1,
    recipient: `0x${"1".repeat(40)}`,
    amount: 10_000_000n,
    sourceDebit: 10_000_000n,
    protocolFee: 30_000n,
    netAmount: 9_970_000n,
    representableAmount: 9_970_000n,
    adapter: TESTNET.router,
    minimum: 9_970_000n,
    providerBudget: 100n,
    estimatedProviderBudget: 80n,
    sourceAmount: 10_000_000n,
    sourceMaximum: 10_000_000n,
    stage: "conversion",
  });
}

beforeEach(() => {
  Object.defineProperty(HTMLDialogElement.prototype, "showModal", {
    configurable: true,
    writable: true,
    value: function showModal(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, "close", {
    configurable: true,
    writable: true,
    value: function close(this: HTMLDialogElement) {
      this.open = false;
    },
  });
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string): MediaQueryList => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      addListener: () => undefined,
      // eslint-disable-next-line @typescript-eslint/no-deprecated
      removeListener: () => undefined,
      dispatchEvent: () => false,
    }),
  });
});

afterEach(() => {
  document.body.innerHTML = "";
});

function PickerHarness({ onSelection }: { onSelection: (asset: SourceAsset) => void }) {
  const [selected, setSelected] = useState<SourceAsset>(USDC);
  const [reviewed, setReviewed] = useState<ReviewedIntentSnapshot | null>(null);
  return (
    <>
      <form aria-label="Bridge form">
        <output data-testid="source-asset">{selected.id}</output>
        <output data-testid="source-issuer">{selected.issuer ?? "native"}</output>
        <button
          type="button"
          onClick={() => {
            setReviewed(reviewedIntentFor(selected));
          }}
        >
          Review transfer
        </button>
      </form>
      {reviewed && (
        <output data-testid="reviewed-asset">
          {reviewed.asset.id}:{reviewed.asset.issuer}
        </output>
      )}
      <SourceAssetPicker
        selected={selected}
        balances={[assetA, assetB]}
        onSelect={(asset) => {
          onSelection(asset);
          setSelected(asset);
          setReviewed(null);
        }}
        onClose={() => undefined}
      />
    </>
  );
}

async function mountHarness(onSelection: (asset: SourceAsset) => void) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<PickerHarness onSelection={onSelection} />);
    await Promise.resolve();
  });
  return {
    container,
    async unmount() {
      await act(async () => {
        root.unmount();
        await Promise.resolve();
      });
    },
  };
}

function optionFor(container: HTMLElement, balance: string): HTMLButtonElement {
  const option = [...container.querySelectorAll<HTMLButtonElement>("button[aria-pressed]")].find(
    (button) => {
      const text = button.textContent;
      return text.includes(balance) && text.includes("USD");
    },
  );
  if (!option) throw new Error(`Missing USD option with balance ${balance}`);
  return option;
}

async function chooseAsset(container: HTMLElement, balance: string) {
  await act(async () => {
    optionFor(container, balance).click();
    await Promise.resolve();
  });
}

function reviewButton(container: HTMLElement): HTMLButtonElement {
  const button = [...container.querySelectorAll<HTMLButtonElement>("button")].find(
    (candidate) => candidate.textContent.trim() === "Review transfer",
  );
  if (!button) throw new Error("Missing review button");
  return button;
}

async function reviewSelectedAsset(container: HTMLElement) {
  await act(async () => {
    reviewButton(container).click();
    await Promise.resolve();
  });
  return container.querySelector('[data-testid="reviewed-asset"]')?.textContent ?? null;
}

describe("Selecting two Stellar assets that share a code", () => {
  it("selects each issuer with its own balance and canonical identity", async () => {
    const selections: SourceAsset[] = [];
    const view = await mountHarness((asset) => selections.push(asset));
    const optionA = optionFor(view.container, "10.0000000");
    const optionB = optionFor(view.container, "20.0000000");
    expect(optionA).not.toBe(optionB);
    expect(optionA.textContent).toContain(issuerA.slice(0, 7));
    expect(optionB.textContent).toContain(issuerB.slice(0, 7));

    await chooseAsset(view.container, "10.0000000");
    expect(selections.at(-1)?.id).toBe(`USD:${issuerA}`);
    expect(selections.at(-1)?.issuer).toBe(issuerA);
    expect(view.container.querySelector('[data-testid="source-asset"]')?.textContent).toBe(
      `USD:${issuerA}`,
    );
    expect(view.container.querySelector('[data-testid="source-issuer"]')?.textContent).toBe(
      issuerA,
    );
    expect(optionFor(view.container, "10.0000000").getAttribute("aria-pressed")).toBe("true");
    expect(optionFor(view.container, "20.0000000").getAttribute("aria-pressed")).toBe("false");

    await chooseAsset(view.container, "20.0000000");
    expect(selections.at(-1)?.id).toBe(`USD:${issuerB}`);
    expect(selections.at(-1)?.issuer).toBe(issuerB);
    expect(selections.at(-1)?.available).toBe("20.0000000");
    expect(view.container.querySelector('[data-testid="source-asset"]')?.textContent).toBe(
      `USD:${issuerB}`,
    );
    expect(view.container.querySelector('[data-testid="source-issuer"]')?.textContent).toBe(
      issuerB,
    );
    expect(optionFor(view.container, "20.0000000").getAttribute("aria-pressed")).toBe("true");
    expect(optionFor(view.container, "10.0000000").getAttribute("aria-pressed")).toBe("false");
    await view.unmount();
  });

  it("keeps each selected identity separate in the later reviewed intent", async () => {
    const selections: SourceAsset[] = [];
    const view = await mountHarness((asset) => selections.push(asset));

    await chooseAsset(view.container, "10.0000000");
    const reviewedA = await reviewSelectedAsset(view.container);
    expect(reviewedA).toBe(`USD:${issuerA}:${issuerA}`);

    await chooseAsset(view.container, "20.0000000");
    expect(view.container.querySelector('[data-testid="reviewed-asset"]')).toBeNull();
    const reviewedB = await reviewSelectedAsset(view.container);
    expect(reviewedB).toBe(`USD:${issuerB}:${issuerB}`);

    const reviewedIntentA = reviewedIntentFor(selections.at(-2) ?? assetA);
    const reviewedIntentB = reviewedIntentFor(selections.at(-1) ?? assetB);
    expect(reviewedIntentA.asset).toEqual({
      id: `USD:${issuerA}`,
      code: "USD",
      issuer: issuerA,
    });
    expect(reviewedIntentB.asset).toEqual({
      id: `USD:${issuerB}`,
      code: "USD",
      issuer: issuerB,
    });
    expect(reviewedIntentA.asset.id).not.toBe(reviewedIntentB.asset.id);
    expect(reviewedIntentMatches(reviewedIntentA, reviewedIntentB)).toBe(false);
    expect(stellarAsset(assetA).getIssuer()).toBe(issuerA);
    expect(stellarAsset(assetB).getIssuer()).toBe(issuerB);
    expect(stellarAsset(assetA).getCode()).toBe(stellarAsset(assetB).getCode());
    await view.unmount();
  });
});
