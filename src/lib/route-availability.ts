import type { BridgeRoute, DestinationKey } from "../config/testnet";
import type { CapabilityState, RuntimeCapabilities } from "./runtime-capabilities";

export interface RouteCapabilityTracker {
  readonly key: string;
  readonly state: CapabilityState;
}

export interface RouteCapabilityChange {
  readonly key: string;
  readonly previous: CapabilityState;
  readonly current: CapabilityState;
}

const stateWords: Record<CapabilityState, string> = {
  checking: "being checked",
  available: "available",
  missing: "missing",
  unknown: "unconfirmed",
};

export function routeCapabilityKey(destination: DestinationKey, route: BridgeRoute): string {
  return `${destination}:${route}`;
}

export function routeCapabilityState(
  capabilities: RuntimeCapabilities,
  route: BridgeRoute,
): CapabilityState {
  return capabilities.routes[route === 0 ? "cctp" : "relay"];
}

/**
 * Record the capability state for the selected network and route. A changed route that becomes
 * unavailable produces an explanation; the tracked selection itself is never replaced. Checking
 * is transient, so it never overwrites the last settled state or invents a change on first load.
 */
export function nextRouteCapabilityChange(
  previous: RouteCapabilityTracker | null,
  key: string,
  current: CapabilityState,
): { tracker: RouteCapabilityTracker; change: RouteCapabilityChange | null } {
  if (current === "checking") {
    return {
      tracker: previous?.key === key ? previous : { key, state: current },
      change: null,
    };
  }
  const tracker: RouteCapabilityTracker = { key, state: current };
  if (previous?.key !== key) return { tracker, change: null };
  if (previous.state === current) return { tracker, change: null };
  if (current !== "missing" && current !== "unknown") return { tracker, change: null };
  if (previous.state === "checking") return { tracker, change: null };
  return { tracker, change: { key, previous: previous.state, current } };
}

function routeLabel(route: BridgeRoute): string {
  return route === 0 ? "Circle CCTP" : "Axelar ITS";
}

export function routeAvailabilityExplanation({
  destinationName,
  route,
  state,
  change,
}: {
  destinationName: string;
  route: BridgeRoute;
  state: CapabilityState;
  change?: RouteCapabilityChange | null;
}): string | null {
  if (state !== "missing" && state !== "unknown") return null;
  const reason =
    state === "missing"
      ? "The live fee endpoint for this route is missing in the current deployment."
      : "The status of the live fee endpoint for this route could not be confirmed.";
  const kept = `Your ${destinationName} network choice and ${routeLabel(route)} route were kept. No automatic reroute was applied.`;
  const base = `${routeLabel(route)} to ${destinationName} is unavailable. ${reason} Live fees and review are blocked for this route. ${kept}`;
  if (!change) return base;
  return `Route capability metadata changed from ${stateWords[change.previous]} to ${stateWords[change.current]}. ${base}`;
}
