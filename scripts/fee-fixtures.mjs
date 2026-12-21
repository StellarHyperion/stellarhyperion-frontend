#!/usr/bin/env node
/**
 * Local fee endpoint fixtures for frontend debugging.
 *
 * The proxy sits in front of `next dev` and answers the two browser-facing fee endpoints from
 * fixtures. That lets a developer inspect provider payloads, force an unavailable provider and
 * compare UI states without a wallet approval, signature or broadcast. Every other request,
 * including the HMR socket, is forwarded to the dev server.
 *
 * Run `node scripts/fee-fixtures.mjs --print` to inspect the fixtures without starting anything.
 */
import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { connect } from "node:net";
import { connect as tlsConnect } from "node:tls";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const MODES = Object.freeze(["available", "unavailable", "malformed", "slow", "missing"]);
export const RELAY_DESTINATION = "ethereum-sepolia";
export const CCTP_DESTINATIONS = Object.freeze(["sepolia", "base-sepolia", "arc-testnet"]);

const RUNTIME_PROTOCOL = "next-server-v1";
const OBSERVATION_TTL_MS = 30_000;
const RETRY_AFTER_SECONDS = 5;
const AXELAR_ESTIMATE = "150000";
const CIRCLE_FORWARD_MED = "120000";

/** Ten percent headroom, rounded up, matching `src/lib/relay-budget.ts`. */
export function relayBudget(estimate) {
  if (estimate <= 0n) throw new Error("A positive live fee estimate is required.");
  return (estimate * 110n + 99n) / 100n;
}

/** Provider payloads exactly as Axelar and Circle return them. */
export const providerFixtures = Object.freeze({
  axelar: Object.freeze({
    request: Object.freeze({
      method: "POST",
      url: "https://testnet.api.gmp.axelarscan.io",
      body: Object.freeze({
        method: "estimateITSFee",
        sourceChain: "stellar-2026-q1-2",
        destinationChain: "ethereum-sepolia",
        event: "InterchainTransfer",
      }),
    }),
    contentType: "text/plain; charset=utf-8",
    body: AXELAR_ESTIMATE,
  }),
  circle: Object.freeze({
    request: Object.freeze({
      method: "GET",
      url: "https://iris-api-sandbox.circle.com/v2/burn/USDC/fees",
    }),
    body: Object.freeze([
      Object.freeze({
        finalityThreshold: 2000,
        minimumFee: 0,
        forwardFee: Object.freeze({ low: "100000", med: CIRCLE_FORWARD_MED, high: "150000" }),
      }),
    ]),
  }),
});

function observation(now) {
  return {
    observedAt: new Date(now).toISOString(),
    validUntil: new Date(now + OBSERVATION_TTL_MS).toISOString(),
  };
}

/** The relay fee contract the client validates, derived from the Axelar fixture. */
export function relayFeeFixture(now = Date.now()) {
  const estimate = BigInt(AXELAR_ESTIMATE);
  return {
    amount: String(relayBudget(estimate)),
    estimatedAmount: String(estimate),
    token: "XLM",
    decimals: 7,
    destination: RELAY_DESTINATION,
    provider: "Axelar ITS",
    ...observation(now),
    lane: { source: "stellar-testnet", destination: RELAY_DESTINATION, route: 1 },
  };
}

/** The CCTP fee contract the client validates, derived from the Circle fixture. */
export function cctpFeeFixture(destination, now = Date.now()) {
  if (!CCTP_DESTINATIONS.includes(destination))
    throw new Error("Choose a supported CCTP destination.");
  const estimate = BigInt(CIRCLE_FORWARD_MED) * 10n;
  return {
    amount: String(relayBudget(estimate)),
    estimatedAmount: String(estimate),
    token: "USDC",
    decimals: 7,
    destination,
    finality: 2000,
    provider: "Circle CCTP",
    ...observation(now),
    lane: { source: "stellar-testnet", destination, route: 0 },
  };
}

function malformedFee(route, destination) {
  return route === "relay"
    ? {
        amount: "0",
        estimatedAmount: "0",
        token: "XLM",
        decimals: 7,
        destination: RELAY_DESTINATION,
      }
    : {
        amount: "0",
        estimatedAmount: "0",
        token: "USDC",
        decimals: 7,
        destination,
        finality: 2000,
      };
}

function unavailableFee(route) {
  return route === "relay"
    ? {
        error: "Relay gas pricing is unavailable. No transfer can be prepared.",
        diagnostics: { provider: "axelar", estimateStatus: "unavailable" },
      }
    : {
        error: "Circle forwarding pricing is unavailable. Try again later.",
        diagnostics: { provider: "circle", estimateStatus: "unavailable" },
      };
}

function sendJson(response, status, body, headers = {}) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(payload),
    ...headers,
  });
  response.end(payload);
}

function sendCapability(response, route) {
  response.writeHead(204, {
    "x-hyperion-runtime": RUNTIME_PROTOCOL,
    "x-hyperion-fee-route": route,
    "cache-control": "no-store",
  });
  response.end();
}

function delay(milliseconds) {
  return new Promise((settle) => setTimeout(settle, milliseconds));
}

async function readJsonBody(request, limit = 2048) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > limit) throw new Error("The mode request body is too large.");
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
    throw new Error("The mode request body must be a JSON object.");
  return parsed;
}

function record(state, entry) {
  state.requests.push({ at: new Date().toISOString(), ...entry });
  if (state.requests.length > state.logLimit)
    state.requests.splice(0, state.requests.length - state.logLimit);
}

function feeRoute(pathname) {
  if (pathname === "/api/relay-fee") return "relay";
  if (pathname === "/api/cctp-fee") return "cctp";
  return null;
}

function retarget(value, targetUrl) {
  try {
    const url = new URL(value);
    return new URL(url.pathname + url.search + url.hash, targetUrl).toString();
  } catch {
    return value;
  }
}

function forwardedHeaders(request, targetUrl) {
  const headers = { ...request.headers, host: targetUrl.host, "x-forwarded-host": targetUrl.host };
  // The dev server compares Origin with the Host it received. Both are retargeted so its
  // development origin check sees one origin instead of the proxy in front of it.
  if (headers.origin) headers.origin = targetUrl.origin;
  if (headers.referer) headers.referer = retarget(headers.referer, targetUrl);
  return headers;
}

function forward(request, response, state, targetUrl) {
  const send = targetUrl.protocol === "https:" ? httpsRequest : httpRequest;
  const upstream = send(
    {
      protocol: targetUrl.protocol,
      hostname: targetUrl.hostname,
      port: targetUrl.port || undefined,
      method: request.method,
      path: request.url,
      headers: forwardedHeaders(request, targetUrl),
    },
    (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
      if (request.method !== "GET" && request.method !== "HEAD")
        record(state, {
          method: request.method,
          path: request.url,
          route: "app",
          status: answer.statusCode ?? 0,
        });
    },
  );
  upstream.on("error", () => {
    if (!response.headersSent) {
      response.writeHead(502, { "content-type": "text/plain; charset=utf-8" });
    }
    response.end(`The fixture proxy could not reach ${targetUrl.origin}.`);
  });
  request.pipe(upstream);
}

function upgrade(request, socket, head, targetUrl) {
  const secure = targetUrl.protocol === "https:";
  const port = Number(targetUrl.port || (secure ? 443 : 80));
  const upstream = secure
    ? tlsConnect({ host: targetUrl.hostname, port, servername: targetUrl.hostname })
    : connect({ host: targetUrl.hostname, port });
  const ready = secure ? "secureConnect" : "connect";
  upstream.on(ready, () => {
    const lines = [];
    for (let index = 0; index < request.rawHeaders.length; index += 2) {
      const name = request.rawHeaders[index];
      const lower = name.toLowerCase();
      if (lower === "host" || lower === "origin" || lower === "referer") continue;
      lines.push(`${name}: ${request.rawHeaders[index + 1]}`);
    }
    lines.push(`Host: ${targetUrl.host}`);
    if (request.headers.origin) lines.push(`Origin: ${targetUrl.origin}`);
    if (request.headers.referer)
      lines.push(`Referer: ${retarget(request.headers.referer, targetUrl)}`);
    upstream.write(`${request.method} ${request.url} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`);
    if (head?.length) upstream.write(head);
    upstream.pipe(socket);
    socket.pipe(upstream);
  });
  upstream.on("error", () => socket.destroy());
  socket.on("error", () => upstream.destroy());
}

async function serveFee(request, response, url, route, state, delayMs) {
  const mode = state.modes[route];
  const entry = { method: request.method, path: url.pathname + url.search, route, mode };
  if (mode === "missing") {
    record(state, { ...entry, status: 404 });
    if (request.method === "HEAD") {
      response.writeHead(404, { "cache-control": "no-store" });
      response.end();
    } else {
      sendJson(response, 404, { error: "The fee route is not deployed on this host." });
    }
    return;
  }
  if (request.method === "HEAD") {
    record(state, { ...entry, status: 204 });
    sendCapability(response, route);
    return;
  }
  if (request.method !== "GET") {
    record(state, { ...entry, status: 405 });
    sendJson(response, 405, { error: "Use GET or HEAD." }, { allow: "GET, HEAD" });
    return;
  }
  let destination = null;
  if (route === "cctp") {
    destination = url.searchParams.get("destination");
    if (!destination || !CCTP_DESTINATIONS.includes(destination)) {
      record(state, { ...entry, status: 400 });
      sendJson(response, 400, { error: "Choose a supported fee request.", code: "BAD_REQUEST" });
      return;
    }
  }
  if (mode === "unavailable") {
    record(state, { ...entry, status: 503 });
    sendJson(response, 503, unavailableFee(route), { "retry-after": String(RETRY_AFTER_SECONDS) });
    return;
  }
  if (mode === "malformed") {
    record(state, { ...entry, status: 200 });
    sendJson(response, 200, malformedFee(route, destination));
    return;
  }
  if (mode === "slow") await delay(delayMs);
  record(state, { ...entry, status: 200 });
  sendJson(response, 200, route === "relay" ? relayFeeFixture() : cctpFeeFixture(destination));
}

function catalog(state) {
  return {
    modes: state.modes,
    availableModes: MODES,
    providerFixtures,
    endpoints: {
      relay: {
        path: "/api/relay-fee",
        method: "GET",
        destination: RELAY_DESTINATION,
        sample: relayFeeFixture(),
      },
      cctp: {
        path: "/api/cctp-fee?destination=<key>",
        method: "GET",
        destinations: CCTP_DESTINATIONS,
        sample: cctpFeeFixture(CCTP_DESTINATIONS[0]),
      },
    },
    control: {
      mode: 'POST /__fee-fixtures/mode with a JSON body such as {"relay":"unavailable"}',
      providers: "GET /__fee-fixtures/providers",
      requests: "GET /__fee-fixtures/requests",
    },
  };
}

async function handle(request, response, state, targetUrl, delayMs) {
  try {
    const url = new URL(request.url ?? "/", "http://fixture.local");
    if (url.pathname === "/__fee-fixtures" && request.method === "GET")
      return sendJson(response, 200, catalog(state));
    if (url.pathname === "/__fee-fixtures/providers" && request.method === "GET")
      return sendJson(response, 200, providerFixtures);
    if (url.pathname === "/__fee-fixtures/requests" && request.method === "GET")
      return sendJson(response, 200, { requests: state.requests });
    if (url.pathname === "/__fee-fixtures/mode") {
      if (request.method !== "POST")
        return sendJson(response, 405, { error: "Use POST." }, { allow: "POST" });
      const body = await readJsonBody(request);
      const next = {};
      for (const [route, mode] of Object.entries(body)) {
        if (route !== "relay" && route !== "cctp")
          return sendJson(response, 400, { error: `Unknown fee route ${route}.` });
        if (!MODES.includes(mode))
          return sendJson(response, 400, { error: `Unknown mode ${mode}.` });
        next[route] = mode;
      }
      Object.assign(state.modes, next);
      return sendJson(response, 200, { modes: state.modes });
    }
    const route = feeRoute(url.pathname);
    if (route) return await serveFee(request, response, url, route, state, delayMs);
    forward(request, response, state, targetUrl);
  } catch (error) {
    const message = error instanceof Error ? error.message : "The fee fixture failed.";
    if (response.headersSent) response.end();
    else sendJson(response, 500, { error: message });
  }
}

export function createFeeFixtureProxy({
  target = "http://127.0.0.1:3000",
  modes = {},
  delayMs = 2000,
  logLimit = 200,
} = {}) {
  const targetUrl = new URL(target);
  if (targetUrl.protocol !== "http:" && targetUrl.protocol !== "https:")
    throw new Error("The fixture target must be an http or https URL.");
  const state = {
    modes: { relay: "available", cctp: "available", ...modes },
    requests: [],
    logLimit,
  };
  for (const [route, mode] of Object.entries(state.modes)) {
    if (!MODES.includes(mode)) throw new Error(`Unknown fixture mode for ${route}: ${mode}`);
  }
  const server = createServer((request, response) => {
    void handle(request, response, state, targetUrl, delayMs);
  });
  server.on("upgrade", (request, socket, head) => upgrade(request, socket, head, targetUrl));
  return { server, state, target: targetUrl };
}

export function parseOptions(argv) {
  const options = {
    port: 3100,
    target: "http://127.0.0.1:3000",
    relay: "available",
    cctp: "available",
    delay: 2000,
    print: false,
    help: false,
  };
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    const value = () => {
      const next = argv[index + 1];
      if (next === undefined) throw new Error(`Missing value for ${argument}.`);
      index += 1;
      return next;
    };
    switch (argument) {
      case "--port":
        options.port = Number(value());
        break;
      case "--target":
        options.target = value();
        break;
      case "--relay":
        options.relay = value();
        break;
      case "--cctp":
        options.cctp = value();
        break;
      case "--delay":
        options.delay = Number(value());
        break;
      case "--print":
        options.print = true;
        break;
      case "--help":
      case "-h":
        options.help = true;
        break;
      default:
        throw new Error(`Unknown option ${argument}.`);
    }
  }
  if (!Number.isInteger(options.port) || options.port < 0 || options.port > 65535)
    throw new Error("Choose a port between 0 and 65535.");
  if (!MODES.includes(options.relay)) throw new Error(`Unknown relay mode ${options.relay}.`);
  if (!MODES.includes(options.cctp)) throw new Error(`Unknown cctp mode ${options.cctp}.`);
  if (!Number.isInteger(options.delay) || options.delay < 0 || options.delay > 60_000)
    throw new Error("Choose a delay between 0 and 60000 milliseconds.");
  const target = new URL(options.target);
  if (target.protocol !== "http:" && target.protocol !== "https:")
    throw new Error("The fixture target must be an http or https URL.");
  return options;
}

function usage() {
  return [
    "Usage: node scripts/fee-fixtures.mjs [options]",
    "",
    "  --port <number>    Port for the fixture proxy. Default 3100.",
    "  --target <url>     Dev server to forward other requests to. Default http://127.0.0.1:3000.",
    "  --relay <mode>     Relay fixture mode. Default available.",
    "  --cctp <mode>      CCTP fixture mode. Default available.",
    "  --delay <ms>       Delay used by the slow mode. Default 2000.",
    "  --print            Print the fixtures and exit.",
    "  --help             Print this message.",
    "",
    `Modes: ${MODES.join(", ")}`,
  ].join("\n");
}

async function main() {
  const options = parseOptions(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }
  if (options.print) {
    console.log(
      JSON.stringify(
        {
          providerFixtures,
          relay: relayFeeFixture(),
          cctp: cctpFeeFixture(CCTP_DESTINATIONS[0]),
        },
        null,
        2,
      ),
    );
    return;
  }
  const { server, state } = createFeeFixtureProxy({
    target: options.target,
    modes: { relay: options.relay, cctp: options.cctp },
    delayMs: options.delay,
  });
  await new Promise((ready) => server.listen(options.port, "127.0.0.1", ready));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : options.port;
  console.log(`Fee fixture proxy: http://127.0.0.1:${port}`);
  console.log(`Forwarding everything else to ${options.target}`);
  console.log(`Modes: relay ${state.modes.relay}, cctp ${state.modes.cctp}`);
  console.log(`Open http://127.0.0.1:${port} and enter an amount to compare fee states.`);
  console.log(`Inspect: curl -s http://127.0.0.1:${port}/__fee-fixtures/providers`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  });
}
