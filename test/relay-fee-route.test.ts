import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../src/app/api/relay-fee/route";

const outOfRangeTimestamp = readFileSync(
  new URL("./fixtures/axelar-fee-out-of-range-timestamp.json", import.meta.url),
  "utf8",
);

afterEach(() => {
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
  ])("serializes exact $format provider amounts", async ({
    providerAmount,
    expectedEstimate,
    expectedAmount,
  }) => {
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
  });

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

  it("reports timestamped upstream fees as unavailable instead of accepting their amount", async () => {
    const request = vi
      .fn()
      .mockResolvedValue(new Response(outOfRangeTimestamp, { status: 200 }));
    vi.stubGlobal("fetch", request);

    const response = await GET();

    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(await response.json()).toMatchObject({
      diagnostics: { provider: "axelar", estimateStatus: "unavailable" },
    });
    expect(request).toHaveBeenCalledOnce();
  });
});
