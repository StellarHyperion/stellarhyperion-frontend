import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  nextRouteCapabilityChange,
  routeAvailabilityExplanation,
  routeCapabilityKey,
  routeCapabilityState,
} from "../src/lib/route-availability";
import type { RuntimeCapabilities } from "../src/lib/runtime-capabilities";

const read = (path: string) => readFileSync(join(__dirname, "..", path), "utf-8");

const capabilities = (relay: RuntimeCapabilities["routes"]["relay"], cctp = relay) =>
  ({ routes: { relay, cctp }, readOnlyHistory: true }) as RuntimeCapabilities;

describe("route capability availability changes", () => {
  it("explains an unavailable selected route when initialized", () => {
    const key = routeCapabilityKey("sepolia", 1);
    const state = routeCapabilityState(capabilities("missing"), 1);
    const first = nextRouteCapabilityChange(null, key, state);
    expect(first.change).toBeNull();
    expect(first.tracker).toEqual({ key, state: "missing" });
    const explanation = routeAvailabilityExplanation({
      destinationName: "Ethereum Sepolia",
      route: 1,
      state,
      change: first.change,
    });
    expect(explanation).toMatch(
      /Axelar ITS to Ethereum Sepolia is unavailable.*kept.*No automatic reroute/,
    );
    expect(explanation).not.toContain("changed from");
  });

  it("treats initial discovery as initialization, not as a mid-edit change", () => {
    const key = routeCapabilityKey("sepolia", 1);
    const checking = nextRouteCapabilityChange(null, key, "checking");
    expect(checking.tracker).toEqual({ key, state: "checking" });
    const detected = nextRouteCapabilityChange(checking.tracker, key, "missing");
    expect(detected.change).toBeNull();
    expect(detected.tracker).toEqual({ key, state: "missing" });
  });

  it("explains a mid-edit change while keeping the selected network and route", () => {
    const key = routeCapabilityKey("sepolia", 1);
    const available = nextRouteCapabilityChange(null, key, "available");
    const rechecking = nextRouteCapabilityChange(available.tracker, key, "checking");
    expect(rechecking.tracker).toEqual({ key, state: "available" });
    const changed = nextRouteCapabilityChange(rechecking.tracker, key, "missing");
    expect(changed.tracker).toEqual({ key, state: "missing" });
    expect(changed.change).toEqual({ key, previous: "available", current: "missing" });
    const explanation = routeAvailabilityExplanation({
      destinationName: "Ethereum Sepolia",
      route: 1,
      state: "missing",
      change: changed.change,
    });
    expect(explanation).toMatch(
      /changed from available to missing.*Ethereum Sepolia.*kept.*No automatic reroute/,
    );
  });

  it("keeps the network key stable when a capability changes and clears recovery", () => {
    const key = routeCapabilityKey("base-sepolia", 0);
    const available = nextRouteCapabilityChange(null, key, "available");
    const unknown = nextRouteCapabilityChange(available.tracker, key, "unknown");
    expect(unknown.change).toEqual({ key, previous: "available", current: "unknown" });
    expect(
      routeAvailabilityExplanation({
        destinationName: "Base Sepolia",
        route: 0,
        state: "unknown",
        change: unknown.change,
      }),
    ).toMatch(/changed from available to unconfirmed/);
    const recovered = nextRouteCapabilityChange(unknown.tracker, key, "available");
    expect(recovered.tracker).toEqual({ key, state: "available" });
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
    expect(routeCapabilityState(capabilities("missing", "available"), 1)).toBe("missing");
  });

  it("keeps destination and route selection untouched when metadata changes", () => {
    const bridge = read("src/components/bridge/Bridge.tsx");
    const effect =
      /useEffect\(\(\) => \{\s*const next = nextRouteCapabilityChange\([\s\S]*?\}, \[capabilityKey, capabilityState\]\);/.exec(
        bridge,
      );
    expect(effect).not.toBeNull();
    expect(effect?.[0]).not.toContain("setDestination");
    expect(effect?.[0]).not.toContain("setRoute");
    expect(bridge).toContain('id="route-availability-change"');
    expect(bridge).toContain('role="status"');
    expect(bridge).toContain("data-route-availability={capabilityState}");
  });
});
