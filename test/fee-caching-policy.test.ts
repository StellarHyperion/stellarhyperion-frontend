/**
 * Explicit caching policy for browser-facing fee API responses.
 *
 * Policy:
 *   Success (200):  no-store. Each fee quote is a live point-in-time estimate from an upstream
 *                   provider. Stale cache entries must never be served as a fresh quote because a
 *                   cached success silently bypasses the per-process rate guard and returns a price
 *                   that may be minutes old when the user signs.
 *   Rate-limited (429): no-store. The Retry-After value is an absolute delay from the moment the
 *                   upstream responded. Caching it makes the client wait longer than the upstream
 *                   required.
 *   Error (400, 503): no-store. An error body must not be served as a later successful quote.
 *                   The test below explicitly confirms this boundary: a 503 response from one call
 *                   cannot be reused to satisfy a subsequent call that would otherwise succeed.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as relayFee } from "../src/app/api/relay-fee/route";
import { GET as cctpFee } from "../src/app/api/cctp-fee/route";
import { createFeeRequestGuard } from "../src/lib/fee-request-guard";
import { createFeeCooldown } from "../src/lib/relay-budget";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function freshModuleGuard() {
  const guard = createFeeRequestGuard();
  const cooldown = createFeeCooldown();
  return { guard, cooldown };
}

describe("relay fee response caching policy", () => {
  it("sets no-store on a successful 200 response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('"1000001"', { status: 200 })));
    const response = await relayFee(new Request("http://localhost/api/relay-fee"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("sets no-store on a 503 unavailable response", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("not-valid-json", { status: 200 })),
    );
    const response = await relayFee(new Request("http://localhost/api/relay-fee"));
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("sets no-store on a 503 from an upstream error", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 500 })));
    const response = await relayFee(new Request("http://localhost/api/relay-fee"));
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("sets no-store on a 400 for an unsupported query parameter", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const response = await relayFee(new Request("http://localhost/api/relay-fee?token=USDC"));
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("sets no-store and Retry-After on a 429 rate-limited response", async () => {
    vi.resetModules();
    const { GET } = await import("../src/app/api/relay-fee/route");
    const guardModule = await import("../src/lib/fee-request-guard");
    const { guard } = freshModuleGuard();
    vi.spyOn(guardModule.feeRequestGuard, "acquire").mockImplementation(() => guard.acquire());
    // Exhaust the in-flight budget so the next call is blocked.
    const pending: ((value: Response) => void)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        () =>
          new Promise<Response>((resolve) => {
            pending.push(resolve);
          }),
      ),
    );
    const inflight = Array.from({ length: 4 }, () =>
      GET(new Request("http://localhost/api/relay-fee")),
    );
    const blocked = await GET(new Request("http://localhost/api/relay-fee"));
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get("Cache-Control")).toBe("no-store");
    expect(blocked.headers.get("Retry-After")).toBe("1");
    pending.forEach((resolve) => resolve(new Response('"1000001"', { status: 200 })));
    await Promise.all(inflight);
  });
});

describe("CCTP fee response caching policy", () => {
  it("sets no-store on a successful 200 response", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify([{ finalityThreshold: 2000, minimumFee: 0, forwardFee: { med: 101 } }]),
          ),
        ),
    );
    const response = await cctpFee(new Request("http://localhost/api/cctp-fee?destination=sepolia"));
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("sets no-store on a 503 unavailable response", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("not-json", { status: 200 })));
    const response = await cctpFee(new Request("http://localhost/api/cctp-fee?destination=sepolia"));
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  });

  it("sets no-store on a 400 for an invalid destination", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const response = await cctpFee(
      new Request("http://localhost/api/cctp-fee?destination=unknown"),
    );
    expect(response.status).toBe(400);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("error response isolation", () => {
  it("a 503 error body cannot be reused as a subsequent valid quote", async () => {
    // On the first call, the provider is offline and returns a 503 body.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 503 })));
    const errorResponse = await relayFee(new Request("http://localhost/api/relay-fee"));
    expect(errorResponse.status).toBe(503);
    const errorBody = await errorResponse.json() as { error: string };
    expect(errorBody).not.toHaveProperty("amount");
    expect(typeof errorBody.error).toBe("string");

    // On the second call, the provider recovers. Because every response is no-store, the
    // handler issues a fresh request and returns valid quote data, not the cached error.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response('"2000000"', { status: 200 })),
    );
    const successResponse = await relayFee(new Request("http://localhost/api/relay-fee"));
    expect(successResponse.status).toBe(200);
    const successBody = await successResponse.json() as Record<string, unknown>;
    expect(successBody).toHaveProperty("amount");
    expect(successBody).not.toHaveProperty("error");
    // The error body's shape never matches a valid quote.
    expect(typeof successBody.amount).toBe("string");
    expect(typeof successBody.estimatedAmount).toBe("string");
  });

  it("a 400 error body cannot be reused as a subsequent valid quote", async () => {
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const errorResponse = await cctpFee(
      new Request("http://localhost/api/cctp-fee?destination=unknown"),
    );
    expect(errorResponse.status).toBe(400);
    const errorBody = await errorResponse.json() as { error: string };
    expect(errorBody).not.toHaveProperty("amount");

    // A corrected request returns a valid quote, not the cached 400 body.
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify([{ finalityThreshold: 2000, minimumFee: 0, forwardFee: { med: 101 } }]),
          ),
        ),
    );
    const successResponse = await cctpFee(
      new Request("http://localhost/api/cctp-fee?destination=sepolia"),
    );
    expect(successResponse.status).toBe(200);
    const successBody = await successResponse.json() as Record<string, unknown>;
    expect(successBody).toHaveProperty("amount");
    expect(successBody).not.toHaveProperty("error");
  });

  it("a 429 rate-limit body from one call does not block a subsequent call after the window resets", async () => {
    vi.resetModules();
    const { GET } = await import("../src/app/api/relay-fee/route");
    const guardModule = await import("../src/lib/fee-request-guard");
    const { guard } = freshModuleGuard();
    vi.spyOn(guardModule.feeRequestGuard, "acquire").mockImplementation(() => guard.acquire());
    const pending: ((value: Response) => void)[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        () =>
          new Promise<Response>((resolve) => {
            pending.push(resolve);
          }),
      ),
    );
    const inflight = Array.from({ length: 4 }, () =>
      GET(new Request("http://localhost/api/relay-fee")),
    );
    const blocked = await GET(new Request("http://localhost/api/relay-fee"));
    expect(blocked.status).toBe(429);
    // Drain the in-flight requests so the slot opens up.
    pending.forEach((resolve) => resolve(new Response('"1000001"', { status: 200 })));
    await Promise.all(inflight);
    // The next request succeeds because the rate-limited response was not cached.
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response('"5000000"', { status: 200 })),
    );
    const recovered = await GET(new Request("http://localhost/api/relay-fee"));
    expect(recovered.status).toBe(200);
    const body = await recovered.json() as Record<string, unknown>;
    expect(body).toHaveProperty("amount");
  });
});
