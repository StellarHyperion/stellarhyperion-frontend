import { describe, expect, it } from "vitest";
import { USDC } from "../src/contracts/assets";
import { parseBridgeFormParams } from "../src/components/bridge/Bridge";
import { bridgeDraftHref, isBridgeCompatibleHolding } from "../src/lib/wallet-bridge-link";

const usdc = {
  id: USDC.id,
  code: USDC.code,
  issuer: USDC.issuer,
  trustline: "present" as const,
};

describe("wallet bridge holding links", () => {
  it("accepts native and present trustline holdings with canonical identities", () => {
    expect(
      isBridgeCompatibleHolding({ id: "native", code: "XLM", issuer: null, trustline: "native" }),
    ).toBe(true);
    expect(isBridgeCompatibleHolding(usdc)).toBe(true);
  });

  it("rejects frozen, unauthorized, not-checked and malformed holdings", () => {
    expect(isBridgeCompatibleHolding({ ...usdc, trustline: "frozen" })).toBe(false);
    expect(isBridgeCompatibleHolding({ ...usdc, trustline: "unauthorized" })).toBe(false);
    expect(isBridgeCompatibleHolding({ ...usdc, id: "USDC:not-an-issuer" })).toBe(false);
    expect(isBridgeCompatibleHolding({ ...usdc, code: "OTHER" })).toBe(false);
    expect(isBridgeCompatibleHolding({ ...usdc, trustline: "not-checked" })).toBe(false);
  });

  it("builds a minimal unsigned draft with only the canonical source identity", () => {
    const href = bridgeDraftHref(usdc);
    const url = new URL(href, "https://example.test");
    expect(url.pathname).toBe("/");
    expect([...url.searchParams.keys()]).toEqual(["s"]);
    expect(url.searchParams.get("s")).toBe(usdc.id);
    expect(url.searchParams.get("a")).toBeNull();
    expect(url.searchParams.get("to")).toBeNull();
    expect(url.searchParams.get("d")).toBeNull();
    expect(url.searchParams.get("r")).toBeNull();
    expect(parseBridgeFormParams(url.search)).toEqual({
      amount: "",
      recipient: "",
      destination: "sepolia",
      route: 1,
      source: USDC,
    });
  });
});
