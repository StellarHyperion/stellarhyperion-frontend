import { describe, expect, it } from "vitest";
import { resolveActivityView } from "../src/lib/activity-view";

const base = {
  pending: false,
  error: null,
  filterError: null,
  count: 0,
  filtersActive: false,
};

describe("Activity empty and unavailable fixtures", () => {
  it("unfiltered empty: shows an empty dataset message without a reset action", () => {
    const view = resolveActivityView(base);
    expect(view.kind).toBe("unfiltered-empty");
    if (view.kind !== "unfiltered-empty") return;
    expect(view.message).toContain("No transfers yet");
    expect(view.action).toBeNull();
  });

  it("filtered empty: shows filter copy and a reset action", () => {
    const view = resolveActivityView({ ...base, filtersActive: true });
    expect(view.kind).toBe("filtered-empty");
    if (view.kind !== "filtered-empty") return;
    expect(view.message).toContain("No transfers on this loaded page match");
    expect(view.action).toBe("Clear filters");
  });

  it("API unavailable: shows the failure and retry action instead of an empty message", () => {
    const view = resolveActivityView({
      ...base,
      error: "The transfer indexer is unreachable. On-chain transfers and claims still work.",
    });
    expect(view.kind).toBe("unavailable");
    if (view.kind !== "unavailable") return;
    expect(view.message).toContain("indexer is unreachable");
    expect(view.action).toBe("Retry history lookup");
  });

  it("never treats matching records as empty", () => {
    expect(resolveActivityView({ ...base, count: 1 })).toEqual({ kind: "content" });
  });

  it("keeps loading distinct from an empty dataset", () => {
    expect(resolveActivityView({ ...base, pending: true })).toEqual({
      kind: "loading",
      message: "Loading indexed transfers...",
    });
  });
});
