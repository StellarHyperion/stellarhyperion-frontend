import { afterEach, describe, expect, it } from "vitest";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import {
  CCTP_DESTINATIONS,
  MODES,
  RELAY_DESTINATION,
  cctpFeeFixture,
  createFeeFixtureProxy,
  parseOptions,
  providerFixtures,
  relayBudget,
  relayFeeFixture,
} from "./fee-fixtures.mjs";
import {
  relayBudget as applicationRelayBudget,
  validateFeeObservation,
} from "../src/lib/relay-budget.ts";
import { validateProviderFee } from "../src/lib/fee-schema.ts";
import { parseAxelarFeeEstimate, parseProviderFeeAmount } from "../src/lib/provider-fee.ts";

const open = new Set();

afterEach(async () => {
  await Promise.all(
    [...open].map(
      (server) =>
        new Promise((closed) => {
          server.closeAllConnections?.();
          server.close(closed);
        }),
    ),
  );
  open.clear();
});

async function listen(server) {
  open.add(server);
  await new Promise((ready) => server.listen(0, "127.0.0.1", ready));
  const address = server.address();
  return `http://127.0.0.1:${address.port}`;
}

function upstream() {
  const calls = [];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      calls.push({ method: request.method, path: request.url, body });
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({ method: request.method, path: request.url, body }));
    });
  });
  return { server, calls };
}

async function proxyWith(upstreamUrl, options = {}) {
  const { server, state } = createFeeFixtureProxy({ target: upstreamUrl, ...options });
  const origin = await listen(server);
  return { origin, state };
}

describe("fee fixture contracts", () => {
  it("keeps the headroom rule identical to the application", () => {
    for (const value of [1n, 7n, 150000n, 1234567n, 999999999n]) {
      expect(relayBudget(value)).toBe(applicationRelayBudget(value));
    }
  });

  it("parses the Axelar provider fixture with the application parser", () => {
    expect(parseAxelarFeeEstimate(providerFixtures.axelar.body)).toEqual({
      status: "available",
      amount: 150000n,
    });
  });

  it("parses the Circle forward fee median with the application parser", () => {
    expect(parseProviderFeeAmount(providerFixtures.circle.body[0].forwardFee.med)).toEqual({
      status: "available",
      amount: 120000n,
    });
  });

  it("validates the relay fixture against the client fee contract", () => {
    const fixture = relayFeeFixture();
    expect(() =>
      validateProviderFee(fixture, { token: "XLM", destination: RELAY_DESTINATION }),
    ).not.toThrow();
    expect(() =>
      validateFeeObservation(
        fixture,
        { token: "XLM", destination: RELAY_DESTINATION, route: 1 },
        Date.now(),
      ),
    ).not.toThrow();
    expect(BigInt(fixture.estimatedAmount)).toBeLessThanOrEqual(BigInt(fixture.amount));
  });

  it("validates every CCTP fixture against the client fee contract", () => {
    for (const destination of CCTP_DESTINATIONS) {
      const fixture = cctpFeeFixture(destination);
      expect(() => validateProviderFee(fixture, { token: "USDC", destination })).not.toThrow();
      expect(() =>
        validateFeeObservation(fixture, { token: "USDC", destination, route: 0 }, Date.now()),
      ).not.toThrow();
      expect(fixture.finality).toBe(2000);
      expect(BigInt(fixture.estimatedAmount)).toBe(1200000n);
      expect(BigInt(fixture.amount)).toBe(applicationRelayBudget(1200000n));
    }
  });

  it("rejects an unsupported CCTP destination", () => {
    expect(() => cctpFeeFixture("ethereum-mainnet")).toThrow("supported CCTP destination");
  });
});

describe("fee fixture proxy", () => {
  it("answers capability probes with the runtime markers and no provider work", async () => {
    const dev = upstream();
    const { origin } = await proxyWith(await listen(dev.server));
    const relay = await fetch(`${origin}/api/relay-fee`, { method: "HEAD" });
    expect(relay.status).toBe(204);
    expect(relay.headers.get("x-hyperion-runtime")).toBe("next-server-v1");
    expect(relay.headers.get("x-hyperion-fee-route")).toBe("relay");
    const cctp = await fetch(`${origin}/api/cctp-fee`, { method: "HEAD" });
    expect(cctp.status).toBe(204);
    expect(cctp.headers.get("x-hyperion-fee-route")).toBe("cctp");
    expect(dev.calls).toHaveLength(0);
  });

  it("serves both fee contracts to the client", async () => {
    const dev = upstream();
    const { origin } = await proxyWith(await listen(dev.server));
    const relay = await fetch(`${origin}/api/relay-fee`);
    expect(relay.status).toBe(200);
    const relayBody = await relay.json();
    expect(() =>
      validateProviderFee(relayBody, { token: "XLM", destination: RELAY_DESTINATION }),
    ).not.toThrow();
    const cctp = await fetch(`${origin}/api/cctp-fee?destination=base-sepolia`);
    expect(cctp.status).toBe(200);
    const quote = await cctp.json();
    expect(quote.destination).toBe("base-sepolia");
    expect(quote.finality).toBe(2000);
    expect(() =>
      validateProviderFee(quote, { token: "USDC", destination: "base-sepolia" }),
    ).not.toThrow();
    expect(dev.calls).toHaveLength(0);
  });

  it("requires a supported CCTP destination", async () => {
    const dev = upstream();
    const { origin } = await proxyWith(await listen(dev.server));
    expect((await fetch(`${origin}/api/cctp-fee`)).status).toBe(400);
    expect((await fetch(`${origin}/api/cctp-fee?destination=ethereum-mainnet`)).status).toBe(400);
  });

  it("switches modes at runtime and reports the new state", async () => {
    const dev = upstream();
    const { origin } = await proxyWith(await listen(dev.server));
    const update = await fetch(`${origin}/__fee-fixtures/mode`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ relay: "unavailable" }),
    });
    expect(update.status).toBe(200);
    expect((await update.json()).modes).toEqual({ relay: "unavailable", cctp: "available" });
    const unavailable = await fetch(`${origin}/api/relay-fee`);
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get("retry-after")).toBe("5");
    expect((await unavailable.json()).diagnostics.provider).toBe("axelar");
  });

  it("models a missing route with a 404 capability probe", async () => {
    const dev = upstream();
    const { origin } = await proxyWith(await listen(dev.server), { modes: { relay: "missing" } });
    expect((await fetch(`${origin}/api/relay-fee`, { method: "HEAD" })).status).toBe(404);
    expect((await fetch(`${origin}/api/relay-fee`)).status).toBe(404);
    expect((await fetch(`${origin}/api/cctp-fee`, { method: "HEAD" })).status).toBe(204);
  });

  it("serves a malformed contract that the client rejects", async () => {
    const dev = upstream();
    const { origin } = await proxyWith(await listen(dev.server), { modes: { relay: "malformed" } });
    const response = await fetch(`${origin}/api/relay-fee`);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(() =>
      validateProviderFee(body, { token: "XLM", destination: RELAY_DESTINATION }),
    ).toThrow("schema validation");
  });

  it("delays only the slow mode", async () => {
    const dev = upstream();
    const { origin } = await proxyWith(await listen(dev.server), {
      modes: { relay: "slow" },
      delayMs: 120,
    });
    const started = Date.now();
    const response = await fetch(`${origin}/api/relay-fee`);
    expect(response.status).toBe(200);
    expect(Date.now() - started).toBeGreaterThanOrEqual(80);
  });

  it("rejects unknown routes and modes", async () => {
    const dev = upstream();
    const { origin } = await proxyWith(await listen(dev.server));
    const unknownMode = await fetch(`${origin}/__fee-fixtures/mode`, {
      method: "POST",
      body: JSON.stringify({ relay: "exploded" }),
    });
    expect(unknownMode.status).toBe(400);
    const unknownRoute = await fetch(`${origin}/__fee-fixtures/mode`, {
      method: "POST",
      body: JSON.stringify({ cosmos: "available" }),
    });
    expect(unknownRoute.status).toBe(400);
  });

  it("forwards every other request to the dev server", async () => {
    const dev = upstream();
    const { origin } = await proxyWith(await listen(dev.server));
    const page = await fetch(`${origin}/bridge?step=2`);
    expect(page.status).toBe(200);
    expect(await page.json()).toMatchObject({ method: "GET", path: "/bridge?step=2" });
    const post = await fetch(`${origin}/api/other`, { method: "POST", body: "payload" });
    expect(post.status).toBe(200);
    expect(await post.json()).toMatchObject({
      method: "POST",
      path: "/api/other",
      body: "payload",
    });
  });

  it("records reads and keeps fee paths away from the dev server", async () => {
    const dev = upstream();
    const { origin } = await proxyWith(await listen(dev.server));
    await fetch(`${origin}/api/relay-fee`, { method: "HEAD" });
    await fetch(`${origin}/api/cctp-fee?destination=sepolia`);
    await fetch(`${origin}/api/other`, { method: "POST", body: "payload" });
    const log = await (await fetch(`${origin}/__fee-fixtures/requests`)).json();
    const feeRequests = log.requests.filter(
      (entry) => entry.route === "relay" || entry.route === "cctp",
    );
    expect(feeRequests).toHaveLength(2);
    expect(feeRequests.every((entry) => entry.method === "HEAD" || entry.method === "GET")).toBe(
      true,
    );
    expect(log.requests.filter((entry) => entry.route === "app")).toHaveLength(1);
    expect(dev.calls.map((call) => call.path)).toEqual(["/api/other"]);
  });

  it("publishes the provider fixtures and catalog", async () => {
    const dev = upstream();
    const { origin } = await proxyWith(await listen(dev.server));
    const providers = await (await fetch(`${origin}/__fee-fixtures/providers`)).json();
    expect(providers.axelar.body).toBe("150000");
    expect(providers.circle.body[0].finalityThreshold).toBe(2000);
    const catalog = await (await fetch(`${origin}/__fee-fixtures`)).json();
    expect(catalog.modes).toEqual({ relay: "available", cctp: "available" });
    expect(catalog.availableModes).toEqual(MODES);
    expect(catalog.endpoints.relay.destination).toBe(RELAY_DESTINATION);
  });

  it("rejects an unknown mode at startup", () => {
    expect(() => createFeeFixtureProxy({ modes: { relay: "exploded" } })).toThrow(
      "Unknown fixture mode",
    );
  });
});

describe("fee fixture documentation", () => {
  const read = (relative) => readFile(new URL(relative, import.meta.url), "utf8");

  it("documents every mode and the run command", async () => {
    const doc = await read("../docs/fee-endpoint-fixtures.md");
    for (const mode of MODES) expect(doc).toContain(`\`${mode}\``);
    expect(doc).toContain("npm run fee:fixtures");
    expect(doc).toContain("scripts/fee-fixtures.mjs");
  });

  it("quotes interface strings that still exist in the source", async () => {
    const doc = await read("../docs/fee-endpoint-fixtures.md");
    const bridge = await read("../src/components/bridge/Bridge.tsx");
    const budget = await read("../src/lib/relay-budget.ts");
    const schema = await read("../src/lib/fee-schema.ts");
    expect(doc).toContain("Live fees are unavailable for this route.");
    expect(bridge).toContain("Live fees are unavailable for this route.");
    expect(budget).toContain("Live bridge pricing is rate-limited. Try again in");
    expect(schema).toContain("Provider fee response failed schema validation.");
  });
});

describe("fee fixture options", () => {
  it("parses the documented flags", () => {
    const options = parseOptions([
      "--port",
      "3200",
      "--target",
      "http://127.0.0.1:3001",
      "--relay",
      "unavailable",
      "--cctp",
      "slow",
      "--delay",
      "50",
    ]);
    expect(options).toMatchObject({
      port: 3200,
      target: "http://127.0.0.1:3001",
      relay: "unavailable",
      cctp: "slow",
      delay: 50,
    });
  });

  it("rejects unknown flags, modes and targets", () => {
    expect(() => parseOptions(["--nope"])).toThrow("Unknown option");
    expect(() => parseOptions(["--relay", "exploded"])).toThrow("Unknown relay mode");
    expect(() => parseOptions(["--target", "ftp://127.0.0.1"])).toThrow("http or https");
    expect(() => parseOptions(["--delay", "-1"])).toThrow("delay");
  });
});
