// @vitest-environment jsdom

import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  exportCheckpoint,
  type TransferCheckpoint,
} from "../src/contracts/checkpoint";
import type { RecoveryAudit } from "../src/lib/checkpoint-reconciliation";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const checkpoint: TransferCheckpoint = {
  router: "CCXPCT3YFLVANSF3AQMYCCZVGCMLTURAYQ6O6DYGQJMTKVYQL6NTOC2V",
  account: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  recipient: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  destination: "sepolia",
  route: 1,
  bridgeAmount: "10000000",
  stage: "bridge",
  txHash: "a".repeat(64),
  revision: 1,
};

const exported = exportCheckpoint(checkpoint);

const control = vi.hoisted(() => ({
  reconcile: vi.fn<() => Promise<RecoveryAudit>>(),
  retain: vi.fn<() => Promise<void>>(),
}));

vi.mock("../src/contracts/checkpoint", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/contracts/checkpoint")>();
  return {
    ...actual,
    getTransferCheckpoint: () => checkpoint,
  };
});

vi.mock("../src/lib/checkpoint-reconciliation", () => ({
  reconcileCheckpointImport: () => control.reconcile(),
  retainRecoveryAudit: () => control.retain(),
}));

import { CheckpointRecoveryInspector } from "../src/components/bridge/CheckpointRecoveryInspector";
import { RuntimeCapabilitiesProvider } from "../src/lib/runtime-capabilities-context";

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("CheckpointRecoveryInspector lookup observations", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-17T12:00:00.000Z"));
    control.reconcile.mockReset();
    control.retain.mockReset().mockResolvedValue(undefined);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    container.remove();
    vi.useRealTimers();
  });

  it("covers unknown, cached (after failed refresh), and current observations", async () => {
    await act(async () => {
      root.render(
        <RuntimeCapabilitiesProvider>
          <CheckpointRecoveryInspector checkpoint={checkpoint} sourceResult={null} />
        </RuntimeCapabilitiesProvider>,
      );
    });

    const region = () => container.querySelector('[role="region"]');
    const textarea = container.querySelector("textarea");
    const checkButton = () =>
      Array.from(container.querySelectorAll("button")).find((button) =>
        button.textContent?.includes("Check recovery evidence"),
      );

    // 1. Unknown: before any lookup has run.
    expect(region()?.getAttribute("data-observation-state")).toBe("unknown");
    expect(region()?.textContent).toContain("No recovery readings yet");

    // Enter recovery metadata and fail the first lookup (still unknown, but shows failed attempt).
    await act(async () => {
      if (!textarea) throw new Error("missing textarea");
      const setter = Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value",
      )?.set;
      setter?.call(textarea, exported);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });

    control.reconcile.mockRejectedValueOnce(new Error("RPC offline"));
    await act(async () => {
      checkButton()?.click();
    });
    await flush();

    expect(region()?.getAttribute("data-observation-state")).toBe("unknown");
    expect(region()?.getAttribute("data-failed-attempt-at")).toBe("2026-12-17T12:00:00.000Z");
    expect(region()?.textContent).toContain("Last successful checkpoint lookup: none yet.");
    expect(region()?.textContent).toContain("Last failed attempt: 2026-12-17T12:00:00.000Z");

    // 2. Current: a lookup succeeds at 12:01:00.
    vi.setSystemTime(new Date("2026-12-17T12:01:00.000Z"));
    control.reconcile.mockResolvedValueOnce({
      auditVersion: 1,
      checkedAt: "2026-12-17T12:01:00.000Z",
      comparison: "same",
      unresolved: false,
      records: [{ metadata: exported, status: "confirmed", source: "rpc" }],
    });
    await act(async () => {
      checkButton()?.click();
    });
    await flush();

    expect(region()?.getAttribute("data-observation-state")).toBe("current");
    expect(region()?.getAttribute("data-checked-at")).toBe("2026-12-17T12:01:00.000Z");
    expect(region()?.getAttribute("data-failed-attempt-at")).toBeNull();
    expect(region()?.textContent).toContain("Checked 2026-12-17T12:01:00.000Z.");
    expect(region()?.textContent).not.toContain("Last failed attempt:");

    // 3. Cached: a later refresh fails at 12:02:30; earlier observation is preserved.
    vi.setSystemTime(new Date("2026-12-17T12:02:30.000Z"));
    control.reconcile.mockRejectedValueOnce(new Error("RPC timeout"));
    await act(async () => {
      checkButton()?.click();
    });
    await flush();

    expect(region()?.getAttribute("data-observation-state")).toBe("cached");
    expect(region()?.getAttribute("data-checked-at")).toBe("2026-12-17T12:01:00.000Z");
    expect(region()?.getAttribute("data-failed-attempt-at")).toBe("2026-12-17T12:02:30.000Z");
    expect(region()?.textContent).toContain("Checked 2026-12-17T12:01:00.000Z.");
    expect(region()?.textContent).toContain("Last failed attempt: 2026-12-17T12:02:30.000Z");
  });
});
