import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { exportCheckpoint, importCheckpoint } from "../src/contracts/checkpoint";
import type { RecoveryAudit } from "../src/lib/checkpoint-reconciliation";
import {
  formatElapsedTime,
  recoveryDiagnosticReadings,
  recoveryLookupStatus,
} from "../src/lib/recovery-diagnostics";

const metadata = exportCheckpoint({
  router: "CCXPCT3YFLVANSF3AQMYCCZVGCMLTURAYQ6O6DYGQJMTKVYQL6NTOC2V",
  account: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
  recipient: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  destination: "sepolia",
  route: 1,
  bridgeAmount: "10000000",
  stage: "bridge",
  txHash: "a".repeat(64),
});

function audit(checkedAt: string): RecoveryAudit {
  return {
    auditVersion: 1,
    checkedAt,
    comparison: "same",
    unresolved: false,
    records: [{ metadata, status: "confirmed", source: "rpc" }],
  };
}

afterEach(() => {
  vi.useRealTimers();
});

describe("Recovery diagnostics across local midnight", () => {
  it("keeps absolute chain readings unchanged while elapsed labels update", () => {
    const checked = new Date(2026, 11, 16, 23, 59, 30);
    const beforeMidnight = new Date(2026, 11, 16, 23, 59, 50);
    const afterMidnight = new Date(2026, 11, 17, 0, 1, 30);
    const value = audit(checked.toISOString());
    const before = recoveryDiagnosticReadings(value, beforeMidnight.getTime());
    const after = recoveryDiagnosticReadings(value, afterMidnight.getTime());
    expect(after.checkedAt).toBe(before.checkedAt);
    expect(after.comparison).toBe(before.comparison);
    expect(after.unresolved).toBe(before.unresolved);
    expect(after.records).toEqual(before.records);
    expect(after.records[0]?.hash).toBe("a".repeat(64));
    expect(before.elapsed).toBe("20 seconds ago");
    expect(after.elapsed).toBe("2 minutes ago");
    expect(importCheckpoint(metadata)?.txHash).toBe("a".repeat(64));
  });

  it("uses the local clock when a mocked timer crosses midnight", () => {
    vi.useFakeTimers();
    const checked = new Date(2026, 11, 16, 23, 59, 0);
    vi.setSystemTime(checked);
    const checkedAt = new Date(Date.now()).toISOString();
    expect(formatElapsedTime(checkedAt, Date.now())).toBe("just now");
    vi.setSystemTime(new Date(2026, 11, 17, 0, 0, 45));
    expect(formatElapsedTime(checkedAt, Date.now())).toBe("1 minute ago");
    vi.setSystemTime(new Date(2026, 11, 17, 0, 2, 0));
    expect(formatElapsedTime(checkedAt, Date.now())).toBe("3 minutes ago");
  });

  it("exposes a persistent, live diagnostic region that keeps readings in place", () => {
    const component = readFileSync(
      join(__dirname, "../src/components/bridge/CheckpointRecoveryInspector.tsx"),
      "utf8",
    );
    expect(component).toContain('role="region"');
    expect(component).toContain('aria-live="polite"');
    expect(component).toContain("recoveryDiagnostics");
    expect(component).toContain("recoveryDiagnosticReadings");
    expect(component).toContain("setInterval");
    expect(component).not.toContain("autoFocus");
    expect(component).not.toContain("autofocus");
  });

  it("distinguishes unknown, cached, and current lookup observations", () => {
    const now = Date.parse("2026-12-17T12:00:00.000Z");
    const earlierSuccess = "2026-12-17T11:55:00.000Z";
    const failedAttempt = "2026-12-17T11:59:30.000Z";

    // Unknown: no successful lookup yet (initial or after a failed first attempt).
    expect(recoveryLookupStatus(null, null, false, now)).toEqual({
      state: "unknown",
      lastSuccessAt: null,
      lastSuccessElapsed: null,
      lastAttemptAt: null,
      lastAttemptElapsed: null,
      lastAttemptFailed: false,
    });
    expect(recoveryLookupStatus(null, failedAttempt, true, now)).toEqual({
      state: "unknown",
      lastSuccessAt: null,
      lastSuccessElapsed: null,
      lastAttemptAt: failedAttempt,
      lastAttemptElapsed: "30 seconds ago",
      lastAttemptFailed: true,
    });

    // Cached: earlier successful observation preserved when a later refresh fails.
    expect(recoveryLookupStatus(earlierSuccess, failedAttempt, true, now)).toEqual({
      state: "cached",
      lastSuccessAt: earlierSuccess,
      lastSuccessElapsed: "5 minutes ago",
      lastAttemptAt: failedAttempt,
      lastAttemptElapsed: "30 seconds ago",
      lastAttemptFailed: true,
    });

    // Current: latest lookup succeeded.
    const currentSuccess = "2026-12-17T11:59:58.000Z";
    expect(recoveryLookupStatus(currentSuccess, currentSuccess, false, now)).toEqual({
      state: "current",
      lastSuccessAt: currentSuccess,
      lastSuccessElapsed: "2 seconds ago",
      lastAttemptAt: currentSuccess,
      lastAttemptElapsed: "2 seconds ago",
      lastAttemptFailed: false,
    });
  });
});
