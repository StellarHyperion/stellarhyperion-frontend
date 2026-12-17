import { describe, expect, it } from "vitest";
import type { FormattedTransfer } from "../src/api/backend";
import { TESTNET } from "../src/config/testnet";
import { hasVerifiedDestinationEvidence } from "../src/lib/evidence";
import {
  ACTIVITY_FILTER_PRESETS,
  applyActivityFilterPreset,
  buildActivityFilterPresetHref,
  readActivityFilterPreset,
} from "../src/lib/transfer-filter-presets";

function transfer(overrides: Partial<FormattedTransfer> = {}): FormattedTransfer {
  return {
    id: "transfer-1",
    stage: "delivering",
    route: 1,
    origin: {
      chain: "stellar-testnet",
      nonce: "1",
      sender: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
      token: TESTNET.token,
      router: TESTNET.router,
      revision: "b".repeat(64),
      symbol: "USDC",
      decimals: 7,
      grossAmount: "10000000",
      fee: "30000",
      netAmount: "9970000",
      block: "123",
      txHash: "a".repeat(64),
      observedAt: "2026-11-18T12:00:00.000Z",
    },
    destination: {
      chain: "sepolia",
      recipient: "0x0000000000000000000000000000000000000001",
      delivered: false,
      block: null,
      txHash: null,
      deliveredAt: null,
    },
    rail: null,
    claim: null,
    ...overrides,
  };
}

describe("Activity filter presets", () => {
  it("reads and builds linkable canonical preset URLs", () => {
    expect(ACTIVITY_FILTER_PRESETS.map((preset) => preset.key)).toContain("source-confirmed");
    expect(ACTIVITY_FILTER_PRESETS.map((preset) => preset.key)).toContain("destination-verified");
    expect(readActivityFilterPreset("?preset=source-confirmed").preset?.key).toBe(
      "source-confirmed",
    );
    expect(buildActivityFilterPresetHref("source-confirmed")).toBe(
      "/transfers?preset=source-confirmed",
    );
    const usdc = buildActivityFilterPresetHref("canonical-usdc");
    expect(usdc).toBe(`/transfers?preset=canonical-usdc&asset=${TESTNET.token}`);
    expect(readActivityFilterPreset("?preset=unknown").error).toContain("not recognized");
    expect(
      readActivityFilterPreset("?preset=source-confirmed&preset=destination-verified").error,
    ).toContain("one Activity filter preset");
  });

  it("filters loaded transfers with existing evidence without changing verification", () => {
    const pending = transfer({ id: "pending" });
    const failed = transfer({
      id: "failed",
      stage: "failed",
      origin: { ...pending.origin, txHash: "c".repeat(64) },
    });
    const delivered = transfer({
      id: "delivered",
      stage: "delivered",
      destination: {
        ...pending.destination,
        delivered: true,
        txHash: `0x${"d".repeat(64)}`,
        amount: "9970000",
        decimals: 7,
      },
    });
    const candidate = transfer({
      id: "candidate",
      destination: {
        ...pending.destination,
        delivered: true,
        txHash: null,
      },
    });
    const invalidated = transfer({
      id: "invalidated",
      destination: {
        ...pending.destination,
        delivered: true,
        txHash: `0x${"e".repeat(64)}`,
      },
      proofRevision: {
        status: "invalidated",
        previousTxHash: null,
        replacementTxHash: null,
        reason: null,
      },
    });
    const otherToken = transfer({
      id: "other-token",
      origin: { ...pending.origin, token: "COTHERTOKEN" },
    });
    const all = [pending, failed, delivered, candidate, invalidated, otherToken];

    const sourceConfirmed = readActivityFilterPreset("?preset=source-confirmed").preset;
    const destinationVerified = readActivityFilterPreset("?preset=destination-verified").preset;
    const canonicalUsdc = readActivityFilterPreset("?preset=canonical-usdc").preset;

    expect(applyActivityFilterPreset(all, sourceConfirmed).map((item) => item.id)).toEqual([
      "pending",
      "delivered",
      "candidate",
      "invalidated",
      "other-token",
    ]);
    expect(applyActivityFilterPreset(all, destinationVerified).map((item) => item.id)).toEqual([
      "delivered",
    ]);
    expect(applyActivityFilterPreset(all, canonicalUsdc).map((item) => item.id)).toEqual([
      "pending",
      "failed",
      "delivered",
      "candidate",
      "invalidated",
    ]);
    expect(applyActivityFilterPreset(all, null)).toBe(all);

    // Applying a preset only narrows the page; it does not change evidence classification.
    expect(hasVerifiedDestinationEvidence(delivered)).toBe(true);
    expect(hasVerifiedDestinationEvidence(candidate)).toBe(false);
    expect(hasVerifiedDestinationEvidence(invalidated)).toBe(false);
    expect(hasVerifiedDestinationEvidence(pending)).toBe(false);
  });
});
