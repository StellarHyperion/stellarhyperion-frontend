import { describe, expect, it } from "vitest";
import { deliveryProofState, describeProofLegStatus } from "../src/lib/proof-state";
import type { FormattedTransfer } from "../src/api/backend";

const transfer = (overrides: Partial<FormattedTransfer> = {}): FormattedTransfer => ({
  id: "1",
  stage: "delivered",
  route: 0,
  origin: {
    chain: "stellar-testnet",
    nonce: "1",
    sender: "G...",
    token: "C...",
    grossAmount: "10",
    fee: "1",
    netAmount: "9",
    block: "1",
    txHash: "a".repeat(64),
    observedAt: "2026-01-01",
  },
  destination: {
    chain: "sepolia",
    recipient: "0x1111111111111111111111111111111111111111",
    delivered: true,
    amount: "8",
    decimals: 6,
    txHash: "b".repeat(64),
    symbol: "USDC",
    token: "USDC",
    block: "2",
    deliveredAt: "2026-01-01",
  },
  rail: null,
  claim: null,
  ...overrides,
});

describe("delivery proof state", () => {
  it("requires destination payment evidence before rendering delivered", () => {
    expect(
      deliveryProofState(transfer({ destination: { ...transfer().destination, txHash: null } }), {
        status: "confirmed",
        txHash: "a".repeat(64),
      }),
    ).toBe("unresolved");
    expect(deliveryProofState(transfer(), { status: "confirmed", txHash: "a".repeat(64) })).toBe(
      "delivered",
    );
  });
  it("does not report delivered when a destination proof revision is invalidated", () => {
    expect(
      deliveryProofState(
        transfer({
          proofRevision: {
            status: "invalidated",
            previousTxHash: "b".repeat(64),
            replacementTxHash: null,
            reason: "destination reorg",
          },
        }),
        { status: "confirmed", txHash: "a".repeat(64) },
      ),
    ).toBe("unresolved");
  });
  it("keeps failed and unresolved evidence distinct", () => {
    expect(deliveryProofState(transfer({ stage: "failed" }), null)).toBe("failed");
    expect(deliveryProofState(null, { status: "confirmed", txHash: "a".repeat(64) })).toBe(
      "unresolved",
    );
  });
});

describe("proof leg status messages (issue 346)", () => {
  it("reports missing source proof when neither RPC nor indexer confirms the source", () => {
    const noEvidence = describeProofLegStatus(null, null);
    expect(noEvidence.kind).toBe("missing-source");
    expect(noEvidence.label).toBe("Missing source proof");
    expect(noEvidence.detail).toContain("source transaction proof");
    expect(noEvidence.detail).not.toMatch(/\d+%/);

    const pendingOrigin = describeProofLegStatus(null, {
      status: "pending",
      txHash: "a".repeat(64),
    });
    expect(pendingOrigin.kind).toBe("missing-source");

    const blankOriginHash = describeProofLegStatus(
      transfer({
        stage: "initiated",
        origin: { ...transfer().origin, txHash: "   " },
        destination: { ...transfer().destination, delivered: false, txHash: null },
      }),
      null,
    );
    expect(blankOriginHash.kind).toBe("missing-source");
  });

  it("reports discovered destination awaiting verification distinctly from missing destination", () => {
    const candidate = describeProofLegStatus(
      transfer({
        stage: "delivering",
        destination: {
          ...transfer().destination,
          delivered: false,
          txHash: "0x" + "b".repeat(64),
          amount: null,
        },
      }),
      { status: "confirmed", txHash: "a".repeat(64) },
    );
    expect(candidate.kind).toBe("destination-awaiting-verification");
    expect(candidate.label).toBe("Destination discovered, awaiting verification");
    expect(candidate.detail).toContain("awaiting verification");
    expect(candidate.detail).not.toMatch(/\d+%/);

    const invalidated = describeProofLegStatus(
      transfer({
        proofRevision: {
          status: "invalidated",
          previousTxHash: "0x" + "b".repeat(64),
          replacementTxHash: null,
          reason: "destination reorg",
        },
      }),
      { status: "confirmed", txHash: "a".repeat(64) },
    );
    expect(invalidated.kind).toBe("destination-awaiting-verification");
    expect(invalidated.label).toBe("Destination proof awaiting re-verification");
    expect(invalidated.detail).toContain("invalidated");
  });

  it("reports missing destination record when source is confirmed but no destination is recorded", () => {
    const sourceOnlyRpc = describeProofLegStatus(null, {
      status: "confirmed",
      txHash: "a".repeat(64),
    });
    expect(sourceOnlyRpc.kind).toBe("missing-destination-record");
    expect(sourceOnlyRpc.label).toBe("Missing destination record");
    expect(sourceOnlyRpc.detail).toContain("confirmed on Stellar");
    expect(sourceOnlyRpc.detail).toContain("destination record");
    expect(sourceOnlyRpc.detail).not.toMatch(/\d+%/);

    const indexedNoDest = describeProofLegStatus(
      transfer({
        stage: "attesting",
        destination: {
          ...transfer().destination,
          delivered: false,
          txHash: null,
          amount: null,
          block: null,
          deliveredAt: null,
        },
      }),
      { status: "confirmed", txHash: "a".repeat(64) },
    );
    expect(indexedNoDest.kind).toBe("missing-destination-record");
    expect(indexedNoDest.detail).toContain("no destination transaction record");

    const indexedWithRailOnly = describeProofLegStatus(
      transfer({
        stage: "delivering",
        rail: {
          status: "candidate",
          railStatus: "executed",
          reference: "https://testnet.axelarscan.io/gmp/0x" + "c".repeat(64),
          attestedAt: "2026-01-01T00:00:00Z",
          lastError: null,
        },
        destination: {
          ...transfer().destination,
          delivered: false,
          txHash: null,
          amount: null,
          block: null,
          deliveredAt: null,
        },
      }),
      { status: "confirmed", txHash: "a".repeat(64) },
    );
    expect(indexedWithRailOnly.kind).toBe("missing-destination-record");
    expect(indexedWithRailOnly.detail).toContain("provider candidate reference");
    expect(indexedWithRailOnly.detail).toContain("no destination transaction record");
  });

  it("keeps missing-source, awaiting-verification, and missing-destination messages distinct", () => {
    const missingSource = describeProofLegStatus(null, null);
    const missingDest = describeProofLegStatus(
      transfer({
        stage: "initiated",
        destination: { ...transfer().destination, delivered: false, txHash: null },
      }),
      { status: "confirmed", txHash: "a".repeat(64) },
    );
    const awaitingDest = describeProofLegStatus(
      transfer({
        stage: "delivering",
        destination: { ...transfer().destination, delivered: false, txHash: "0x" + "b".repeat(64) },
      }),
      { status: "confirmed", txHash: "a".repeat(64) },
    );

    expect(new Set([missingSource.kind, missingDest.kind, awaitingDest.kind]).size).toBe(3);
    expect(new Set([missingSource.label, missingDest.label, awaitingDest.label]).size).toBe(3);
    expect(new Set([missingSource.detail, missingDest.detail, awaitingDest.detail]).size).toBe(3);
  });

  it("reports verified and failed states accurately without progress percentages", () => {
    const verified = describeProofLegStatus(transfer(), {
      status: "confirmed",
      txHash: "a".repeat(64),
    });
    expect(verified.kind).toBe("verified");
    expect(verified.detail).not.toMatch(/\d+%/);

    const failed = describeProofLegStatus(null, { status: "failed", txHash: "a".repeat(64) });
    expect(failed.kind).toBe("failed");
    expect(failed.detail).toContain("failed on Stellar");
  });
});
