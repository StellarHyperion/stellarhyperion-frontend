import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  canResetUnsignedBridgeDraft,
  hasUnsignedBridgeDraft,
  resetUnsignedBridgeDraft,
  type UnsignedBridgeDraft,
} from "../src/lib/bridge-draft";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf-8");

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

  it("allows reset only for an idle unsigned draft without a recoverable operation", () => {
    const draft = { ...emptyDraft, amount: "1" };
    expect(canResetUnsignedBridgeDraft(draft, false, false)).toBe(true);
    expect(canResetUnsignedBridgeDraft(emptyDraft, false, false)).toBe(false);
    expect(canResetUnsignedBridgeDraft(draft, true, false)).toBe(false);
    expect(canResetUnsignedBridgeDraft(draft, false, true)).toBe(false);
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

  it("wires the explicit reset action without touching wallet, network or recovery", () => {
    const bridge = read("src/components/bridge/Bridge.tsx");
    const resetDraft =
      /const resetDraft = useCallback\(\(\) => \{[\s\S]*?\}, \[canResetDraft, draftState, invalidateQuote\]\);/.exec(
        bridge,
      );
    expect(resetDraft).not.toBeNull();
    expect(resetDraft?.[0]).toContain("if (!canResetDraft) return;");
    for (const cleared of [
      "setAmount(cleared.amount)",
      "setRecipient(cleared.recipient)",
      "setReviewing(cleared.reviewing)",
      "setReviewed(null)",
      "setQuoteDiff(null)",
      "setSimulatedState(null)",
      "invalidateQuote()",
    ])
      expect(resetDraft?.[0]).toContain(cleared);
    for (const kept of [
      "setDestination",
      "setRoute",
      "setSource",
      "disconnect",
      "dismissCheckpoint",
      "commitCheckpoint",
    ])
      expect(resetDraft?.[0]).not.toContain(kept);
    expect(bridge).toContain("!checkpoint && unsignedDraftPresent");
    expect(bridge).toContain('id="reset-bridge-draft"');
    expect(bridge).toContain('aria-describedby="reset-draft-help"');
    expect(bridge).toContain("Keeps your wallet connection");
  });
});
