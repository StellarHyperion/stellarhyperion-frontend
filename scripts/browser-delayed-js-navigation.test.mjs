import { describe, expect, it } from "vitest";
import {
  EXPECTED_NAV_ROUTES,
  createScriptGate,
  isDelayedScriptUrl,
  isSubmissionRequest,
} from "./browser-delayed-js-navigation.mjs";

describe("delayed-JS navigation smoke helpers", () => {
  it("delays Next.js client script bundles without blocking HTML, CSS, or API routes", () => {
    expect(isDelayedScriptUrl("http://127.0.0.1:3100/_next/static/chunks/main-app.js")).toBe(true);
    expect(isDelayedScriptUrl("http://127.0.0.1:3100/_next/static/chunks/123.mjs")).toBe(true);
    expect(isDelayedScriptUrl("http://127.0.0.1:3100/")).toBe(false);
    expect(isDelayedScriptUrl("http://127.0.0.1:3100/transfers")).toBe(false);
    expect(isDelayedScriptUrl("http://127.0.0.1:3100/_next/static/css/app.css")).toBe(false);
    expect(isDelayedScriptUrl("http://127.0.0.1:3100/api/deployment")).toBe(false);
    expect(isDelayedScriptUrl("not-a-valid-url")).toBe(false);
  });

  it("holds delayed script requests until released and then passes subsequent scripts immediately", async () => {
    const gate = createScriptGate();
    const order = [];

    expect(gate.isReleased()).toBe(false);
    expect(gate.pendingCount()).toBe(0);

    const first = gate.waitForRelease("/_next/static/chunks/a.js").then(() => order.push("a"));
    const second = gate.waitForRelease("/_next/static/chunks/b.js").then(() => order.push("b"));

    expect(gate.pendingCount()).toBe(2);
    expect(gate.delayedUrls()).toEqual(["/_next/static/chunks/a.js", "/_next/static/chunks/b.js"]);
    expect(order).toEqual([]);

    gate.releaseAll();
    await Promise.all([first, second]);

    expect(gate.isReleased()).toBe(true);
    expect(gate.pendingCount()).toBe(0);
    expect(order).toEqual(["a", "b"]);

    // Scripts arriving after release do not block or add to delayedUrls.
    await gate.waitForRelease("/_next/static/chunks/c.js");
    expect(gate.delayedUrls()).toEqual(["/_next/static/chunks/a.js", "/_next/static/chunks/b.js"]);
  });

  it("flags live Stellar submission POSTs while ignoring reads and spoofed hostnames", () => {
    expect(isSubmissionRequest("POST", "https://soroban-testnet.stellar.org/")).toBe(true);
    expect(isSubmissionRequest("POST", "https://horizon-testnet.stellar.org/transactions")).toBe(
      true,
    );
    expect(isSubmissionRequest("GET", "https://soroban-testnet.stellar.org/")).toBe(false);
    expect(isSubmissionRequest("GET", "https://horizon-testnet.stellar.org/accounts/GABC")).toBe(
      false,
    );
    expect(isSubmissionRequest("POST", "https://evil.com/soroban-testnet.stellar.org")).toBe(false);
    expect(isSubmissionRequest("POST", "https://soroban-testnet.stellar.org.evil.com/")).toBe(
      false,
    );
  });

  it("covers all three public navigation routes", () => {
    expect(EXPECTED_NAV_ROUTES).toEqual([
      { label: "Bridge", href: "/", heading: "Bridge assets" },
      { label: "Activity", href: "/transfers", heading: "Transfer history" },
      { label: "Recover", href: "/recover", heading: "Recover a Stellar claim" },
    ]);
  });
});
