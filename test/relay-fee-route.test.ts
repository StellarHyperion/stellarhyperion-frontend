import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../src/app/api/relay-fee/route";

const outOfRangeTimestamp = readFileSync(
  new URL("./fixtures/axelar-fee-out-of-range-timestamp.json", import.meta.url),
  "utf8",
);

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("relay fee API", () => {
  it.each([
    {
      format: "decimal",
      providerAmount: "9007199254740993",
      expectedEstimate: "9007199254740993",
      expectedAmount: "9907919180215093",
    },
    {
      format: "hex",
      providerAmount: '"0x20000000000001"',
      expectedEstimate: "9007199254740993",
      expectedAmount: "9907919180215093",
    },
  ])(
    "serializes exact $format provider amounts",
    async ({ providerAmount, expectedEstimate, expectedAmount }) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(new Response(providerAmount, { status: 200 })),
      );

      const response = await GET();

      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({
        amount: expectedAmount,
        estimatedAmount: expectedEstimate,
        token: "XLM",
        decimals: 7,
      });
    },
  );

  it.each(["1e3", "1.0"])(
    "does not quote unsupported numeric formatting: %s",
    async (providerAmount) => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(new Response(providerAmount, { status: 200 })),
      );

      const response = await GET();

      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({
        diagnostics: { provider: "axelar", estimateStatus: "incomplete" },
      });
    },
  );

  it("classifies a provider redirect landing on a non-quote page as incomplete", async () => {
    const landingPage = new Response("<!doctype html><title>Provider page not found</title>", {
      status: 200,
      headers: { "Content-Type": "text/html" },
    });
    Object.defineProperties(landingPage, {
      redirected: { value: true },
      url: { value: "https://provider.example/not-found" },
    });
    const fetcher = vi.fn().mockResolvedValue(landingPage);
    vi.stubGlobal("fetch", fetcher);

    const response = await GET();
    const body = await response.json();

    expect(response.status).toBe(503);
    expect(body).toMatchObject({
      error: "Relay gas pricing is unavailable. No transfer can be prepared.",
      diagnostics: { provider: "axelar", estimateStatus: "incomplete" },
    });
    expect(body).not.toHaveProperty("amount");
    expect(body).not.toHaveProperty("estimatedAmount");
    expect(fetcher).toHaveBeenCalledOnce();
    expect(fetcher).toHaveBeenCalledWith(
      "https://testnet.api.gmp.axelarscan.io",
      expect.objectContaining({ method: "POST" }),
    );
  });

  it("reports timestamped upstream fees as unavailable instead of accepting their amount", async () => {
    const request = vi.fn().mockResolvedValue(new Response(outOfRangeTimestamp, { status: 200 }));
    vi.stubGlobal("fetch", request);

    const response = await GET();

    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      diagnostics: { provider: "axelar", estimateStatus: "unavailable" },
    });
    expect(request).toHaveBeenCalledOnce();
  });

  it("aborts a mocked fee fetch on navigation cancellation and serves a clean subsequent request", async () => {
    const fetcher = vi.fn(
      (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener(
            "abort",
            () => {
              reject(new DOMException("aborted", "AbortError"));
            },
            { once: true },
          );
        }),
    );
    vi.stubGlobal("fetch", fetcher);

    const controller = new AbortController();
    const cancelled = GET(
      new Request("http://localhost/api/relay-fee", { signal: controller.signal }),
    );
    controller.abort();

    const cancelledResponse = await cancelled;
    expect(cancelledResponse.status).toBe(503);
    expect(await cancelledResponse.json()).toMatchObject({
      diagnostics: { provider: "axelar", estimateStatus: "unavailable" },
    });

    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response('"1000001"', { status: 200 })));
    const clean = await GET(new Request("http://localhost/api/relay-fee"));
    expect(clean.status).toBe(200);
    expect(await clean.json()).toMatchObject({
      amount: "1100002",
      estimatedAmount: "1000001",
      token: "XLM",
      decimals: 7,
    });

    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("returns unavailable without calling fetch when the relay endpoint is unconfigured", async () => {
    vi.stubEnv("HYPERION_RELAY_FEE_API_URL", "");
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);

    const response = await GET(new Request("http://localhost/api/relay-fee"));

    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      diagnostics: { provider: "axelar", estimateStatus: "unavailable" },
    });
    expect(fetcher).not.toHaveBeenCalled();
  });
});
