// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CheckpointRecoveryInspector } from "../src/components/bridge/CheckpointRecoveryInspector";
import { RecoveryFixtureViewer } from "../src/components/bridge/RecoveryFixtureViewer";
import { STELLAR_DEPLOYMENT } from "../src/config/testnet";
import type { TransferCheckpoint } from "../src/contracts/checkpoint";
import { SYNTHETIC_RECOVERY_FIXTURES } from "../src/lib/recovery-fixtures";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const activeCheckpoint: TransferCheckpoint = {
  schemaVersion: 1,
  revision: 1,
  router: STELLAR_DEPLOYMENT.router,
  chain: STELLAR_DEPLOYMENT.chain,
  deploymentCommit: STELLAR_DEPLOYMENT.commit,
  token: STELLAR_DEPLOYMENT.usdcToken,
  account: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  recipient: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  destination: "sepolia",
  route: 1,
  bridgeAmount: "10000000",
  stage: "bridge",
  txHash: "a".repeat(64),
};

describe("Offline recovery fixture viewer (issue 324)", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("includes checked-in pending, unknown and finalized synthetic cases", () => {
    const categories = new Set(SYNTHETIC_RECOVERY_FIXTURES.map((fixture) => fixture.category));
    expect(categories).toEqual(new Set(["pending", "unknown", "finalized"]));
  });

  it("renders pending, unknown and finalized synthetic cases offline in non-production", () => {
    act(() => {
      root.render(
        <CheckpointRecoveryInspector checkpoint={activeCheckpoint} sourceResult={null} />,
      );
    });

    const viewer = container.querySelector('[data-testid="recovery-fixture-viewer"]');
    expect(viewer).not.toBeNull();

    const select = container.querySelector<HTMLSelectElement>(
      'select[aria-label="Synthetic recovery case"]',
    );
    expect(select).not.toBeNull();

    // Default case: pending
    expect(viewer?.textContent).toContain("The signed source is still pending.");

    // Switch to unknown
    act(() => {
      if (!select) return;
      select.value = "unknown-source";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(viewer?.textContent).toContain("The source outcome is unresolved.");

    // Switch to finalized confirmed
    act(() => {
      if (!select) return;
      select.value = "finalized-confirmed";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(viewer?.textContent).toContain("The bridge source is confirmed.");
    expect(viewer?.textContent).toContain("Every source outcome was independently checked.");

    // Switch to finalized failed
    act(() => {
      if (!select) return;
      select.value = "finalized-failed";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(viewer?.textContent).toContain("The source transaction failed.");
  });

  it("never exposes the fixture viewer in production", () => {
    vi.stubEnv("NODE_ENV", "production");

    act(() => {
      root.render(
        <>
          <RecoveryFixtureViewer />
          <CheckpointRecoveryInspector checkpoint={activeCheckpoint} sourceResult={null} />
        </>,
      );
    });

    expect(container.querySelector('[data-testid="recovery-fixture-viewer"]')).toBeNull();
  });
});
