import { describe, expect, it } from "vitest";
import {
  hasUnsignedBridgeDraft,
  resetUnsignedBridgeDraft,
  type UnsignedBridgeDraft,
} from "../src/lib/bridge-draft";

const emptyDraft: UnsignedBridgeDraft = {
  amount: "",
  recipient: "",
  reviewing: false,
  reviewed: false,
  quoteDiff: false,
  simulated: false,
};

describe("unsigned bridge draft reset", () => {
  it("detects when an unsigned draft exists", () => {
    expect(hasUnsignedBridgeDraft(emptyDraft)).toBe(false);
    expect(hasUnsignedBridgeDraft({ ...emptyDraft, amount: "1" })).toBe(true);
    expect(hasUnsignedBridgeDraft({ ...emptyDraft, recipient: "0x1" })).toBe(true);
    expect(hasUnsignedBridgeDraft({ ...emptyDraft, reviewing: true })).toBe(true);
    expect(hasUnsignedBridgeDraft({ ...emptyDraft, reviewed: true })).toBe(true);
    expect(hasUnsignedBridgeDraft({ ...emptyDraft, quoteDiff: true })).toBe(true);
    expect(hasUnsignedBridgeDraft({ ...emptyDraft, simulated: true })).toBe(true);
  });

  it("clears amount, recipient and review fields only", () => {
    const before = {
      ...emptyDraft,
      amount: "12.5",
      recipient: `0x${"b".repeat(40)}`,
      reviewing: true,
      reviewed: true,
      quoteDiff: true,
      simulated: true,
      walletAddress: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
      destination: "base-sepolia",
      route: 0,
      sourceId: "native",
      checkpoint: {
        txHash: "a".repeat(64),
        stage: "bridge",
        destination: "sepolia",
        route: 1,
      },
    };
    const cleared = resetUnsignedBridgeDraft(before);
    expect(cleared).toMatchObject(emptyDraft);
    expect(cleared.walletAddress).toBe(before.walletAddress);
    expect(cleared.destination).toBe("base-sepolia");
    expect(cleared.route).toBe(0);
    expect(cleared.sourceId).toBe("native");
    expect(cleared.checkpoint).toBe(before.checkpoint);
    expect(before.amount).toBe("12.5");
    expect(hasUnsignedBridgeDraft(cleared)).toBe(false);
  });
});
