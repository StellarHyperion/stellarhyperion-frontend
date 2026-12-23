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
 * unavailable produces an explanation; the tracked selection itself is never replaced.
 */
export function nextRouteCapabilityChange(
  previous: RouteCapabilityTracker | null,
  key: string,
  current: CapabilityState,
): { tracker: RouteCapabilityTracker; change: RouteCapabilityChange | null } {
  const tracker: RouteCapabilityTracker = { key, state: current };
  if (previous?.key !== key) return { tracker, change: null };
  if (previous.state === current) return { tracker, change: null };
  if (current !== "missing" && current !== "unknown") return { tracker, change: null };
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
      ? "The fee endpoint for this route is missing in the current deployment."
      : "The status of the fee endpoint for this route could not be confirmed.";
  const base = `${routeLabel(route)} to ${destinationName} is unavailable. ${reason} Live fees and review are blocked for this route. Your network and route selection was kept. No automatic reroute was applied.`;
  if (!change) return base;
  return `Capability metadata changed from ${change.previous} to ${change.current}. ${base}`;
}
