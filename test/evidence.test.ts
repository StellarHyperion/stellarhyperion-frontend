import { describe, expect, it } from "vitest";
import { type FormattedTransfer } from "../src/api";
import {
  destinationTransactionLinkLabel,
  getEvidenceAwareStage,
  getEvidenceTimeline,
} from "../src/lib/evidence";

const transfer = (overrides: Partial<FormattedTransfer> = {}): FormattedTransfer => ({
  id: "transfer-1",
  stage: "delivering",
  route: 0,
  origin: {
    chain: "stellar-testnet",
    nonce: "1",
    sender: "GABC",
    token: "CUSDC",
    grossAmount: "1000000",
    fee: "1000",
    netAmount: "999000",
    block: "1",
    txHash: "source-hash",
    observedAt: "2026-11-18T00:00:00Z",
  },
  destination: {
    chain: "ethereum-sepolia",
    recipient: "0xrecipient",
    delivered: false,
    block: null,
    txHash: null,
    deliveredAt: null,
  },
  rail: null,
  claim: null,
  ...overrides,
});

describe("transfer evidence timeline", () => {
  it("does not publish provider URLs containing embedded credentials", () => {
    const result = transfer({
      rail: {
        status: "candidate",
        railStatus: "pending",
        reference: "https://user:private@example.com/transfer",
        attestedAt: null,
        lastError: null,
      },
    });
    expect(getEvidenceTimeline(result)[1]?.href).toBeUndefined();
  });
  it("keeps provider execution separate from verified destination delivery", () => {
    const result = transfer({
      stage: "delivered",
      rail: {
        status: "executed",
        railStatus: "executed",
        reference: "provider-candidate-1",
        attestedAt: "2026-11-18T00:01:00Z",
        lastError: null,
      },
    });

    expect(getEvidenceTimeline(result).map((stage) => stage.status)).toEqual([
      "confirmed",
      "candidate",
      "pending",
    ]);
    expect(getEvidenceAwareStage(result)).toBe("destination pending");
  });

  it("links only source and independently verified destination proofs", () => {
    const result = transfer({
      rail: {
        status: "candidate",
        railStatus: "candidate",
        reference: "not-a-public-url",
        attestedAt: null,
        lastError: null,
      },
      destination: {
        chain: "ethereum-sepolia",
        recipient: "0xrecipient",
        delivered: true,
        block: "2",
        txHash: "destination-hash",
        deliveredAt: "2026-11-18T00:02:00Z",
      },
    });

    const timeline = getEvidenceTimeline(result);
    expect(timeline[0]?.href).toContain("stellar.expert");
    expect(timeline[0]?.linkKind).toBe("verified");
    expect(timeline[1]?.href).toBeUndefined();
    expect(timeline[2]?.status).toBe("verified");
    expect(timeline[2]?.linkKind).toBe("verified");
    expect(timeline[2]?.linkLabel).toBe("View verified destination transaction");
    expect(timeline[2]?.href).toContain("etherscan.io");
  });

  it("qualifies candidate transaction links until matching evidence exists", () => {
    const destinationHash = `0x${"b".repeat(64)}`;
    const candidate = transfer({
      stage: "delivering",
      destination: {
        chain: "ethereum-sepolia",
        recipient: "0xrecipient",
        delivered: false,
        block: null,
        txHash: destinationHash,
        deliveredAt: null,
      },
      rail: {
        status: "candidate",
        railStatus: "pending",
        reference: "https://testnet.axelarscan.io/gmp/0x" + "c".repeat(64),
        attestedAt: null,
        lastError: null,
      },
    });
    const timeline = getEvidenceTimeline(candidate);
    expect(timeline.map((stage) => stage.status)).toEqual(["confirmed", "candidate", "candidate"]);
    expect(timeline[1]?.linkKind).toBe("candidate");
    expect(timeline[1]?.linkLabel).toContain("candidate");
    expect(timeline[1]?.linkLabel).toContain("not verified");
    expect(timeline[2]?.linkKind).toBe("candidate");
    expect(timeline[2]?.linkLabel).toBe("View candidate destination transaction (not verified)");
    expect(timeline[2]?.href).toContain(destinationHash);
    expect(destinationTransactionLinkLabel(candidate)).toBe(
      "View candidate destination transaction (not verified)",
    );
    expect(getEvidenceAwareStage(candidate)).toBe("destination pending");
  });

  it("transitions the same destination hash from candidate to verified wording", () => {
    const destinationHash = `0x${"d".repeat(64)}`;
    const destination = {
      chain: "ethereum-sepolia",
      recipient: "0xrecipient",
      block: "2",
      txHash: destinationHash,
      deliveredAt: "2026-11-18T00:02:00Z",
    };
    const candidate = transfer({
      stage: "delivering",
      destination: { ...destination, delivered: false },
    });
    const verified = transfer({
      stage: "delivered",
      destination: { ...destination, delivered: true },
    });
    const before = getEvidenceTimeline(candidate)[2];
    const after = getEvidenceTimeline(verified)[2];
    expect(before?.href).toBe(after?.href);
    expect(before?.href).toContain(destinationHash);
    expect(before?.status).toBe("candidate");
    expect(before?.linkKind).toBe("candidate");
    expect(before?.linkLabel).toContain("not verified");
    expect(after?.status).toBe("verified");
    expect(after?.linkKind).toBe("verified");
    expect(after?.linkLabel).toBe("View verified destination transaction");
    expect(destinationTransactionLinkLabel(candidate)).not.toContain("View verified");
    expect(destinationTransactionLinkLabel(verified)).toContain("View verified");
  });

  it("keeps a hash with an invalidated proof revision out of verified wording", () => {
    const destinationHash = `0x${"e".repeat(64)}`;
    const invalidated = transfer({
      stage: "delivered",
      destination: {
        chain: "ethereum-sepolia",
        recipient: "0xrecipient",
        delivered: true,
        block: "2",
        txHash: destinationHash,
        deliveredAt: "2026-11-18T00:02:00Z",
      },
      proofRevision: {
        status: "invalidated",
        previousTxHash: destinationHash,
        replacementTxHash: null,
        reason: "destination reorg",
      },
    });
    const stage = getEvidenceTimeline(invalidated)[2];
    expect(stage?.status).toBe("candidate");
    expect(stage?.linkKind).toBe("candidate");
    expect(stage?.linkLabel).toBe("View candidate destination transaction (not verified)");
  });
});
