import { describe, expect, it } from "vitest";
import {
  nextRouteCapabilityChange,
  routeAvailabilityExplanation,
  routeCapabilityKey,
  routeCapabilityState,
} from "../src/lib/route-availability";
import type { RuntimeCapabilities } from "../src/lib/runtime-capabilities";

const capabilities = (relay: RuntimeCapabilities["routes"]["relay"], cctp = relay) =>
  ({ routes: { relay, cctp }, readOnlyHistory: true }) as RuntimeCapabilities;

describe("route capability availability changes", () => {
  it("explains an unavailable selected route when initialized", () => {
    const key = routeCapabilityKey("sepolia", 1);
    const state = routeCapabilityState(capabilities("missing"), 1);
    const first = nextRouteCapabilityChange(null, key, state);
    expect(first.change).toBeNull();
    expect(first.tracker).toEqual({ key, state: "missing" });
    expect(
      routeAvailabilityExplanation({
        destinationName: "Ethereum Sepolia",
        route: 1,
        state,
        change: first.change,
      }),
    ).toMatch(/Axelar ITS to Ethereum Sepolia is unavailable.*kept.*No automatic reroute/);
  });

  it("explains a mid-edit change while keeping the selected network and route", () => {
    const key = routeCapabilityKey("sepolia", 1);
    const available = nextRouteCapabilityChange(null, key, "available");
    const changed = nextRouteCapabilityChange(available.tracker, key, "missing");
    expect(changed.tracker).toEqual({ key, state: "missing" });
    expect(changed.change).toEqual({ key, previous: "available", current: "missing" });
    expect(
      routeAvailabilityExplanation({
        destinationName: "Ethereum Sepolia",
        route: 1,
        state: "missing",
        change: changed.change,
      }),
    ).toMatch(/changed from available to missing.*Ethereum Sepolia.*No automatic reroute/);
  });

  it("keeps the network key stable when a capability changes and clears recovery", () => {
    const key = routeCapabilityKey("base-sepolia", 0);
    const checking = nextRouteCapabilityChange(null, key, "checking");
    const unknown = nextRouteCapabilityChange(checking.tracker, key, "unknown");
    expect(unknown.change).toEqual({ key, previous: "checking", current: "unknown" });
    const recovered = nextRouteCapabilityChange(unknown.tracker, key, "available");
    expect(recovered.change).toBeNull();
    expect(
      routeAvailabilityExplanation({
        destinationName: "Base Sepolia",
        route: 0,
        state: "available",
        change: recovered.change,
      }),
    ).toBeNull();
  });

  it("does not carry a notice across a different network or route choice", () => {
    const sepolia = routeCapabilityKey("sepolia", 1);
    const previous = nextRouteCapabilityChange(null, sepolia, "missing");
    const nextKey = routeCapabilityKey("sepolia", 0);
    const changed = nextRouteCapabilityChange(previous.tracker, nextKey, "missing");
    expect(changed).toEqual({ tracker: { key: nextKey, state: "missing" }, change: null });
    expect(routeCapabilityState(capabilities("missing", "available"), 0)).toBe("available");
  });
});
