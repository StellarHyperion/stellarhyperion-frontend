import { afterEach, describe, expect, it, vi } from "vitest";
import { GET } from "../src/app/api/deployment/route";
import { DEPLOYMENT_IDENTITY } from "../src/config/testnet";
import {
  parseFeeProviderCapabilities,
  summarizeFeeProviderCapabilities,
} from "../src/lib/fee-provider-capabilities";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("deployment API fee provider capability status", () => {
  it("returns identity and read-only default fee provider capabilities without calling fetch", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);

    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");

    const body = (await response.json()) as {
      identity: unknown;
      feeProviders: unknown;
    };
    expect(body.identity).toEqual(DEPLOYMENT_IDENTITY);
    expect(body.feeProviders).toEqual({
      readOnly: true,
      methods: {
        relay: {
          provider: "axelar",
          quoteMethod: "estimateITSFee",
          configured: true,
          status: "configured",
        },
        cctp: {
          provider: "circle",
          quoteMethod: "forwardFee",
          configured: true,
          status: "configured",
        },
      },
    });
    expect(parseFeeProviderCapabilities(body.feeProviders)).toEqual(body.feeProviders);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("reports missing relay configuration independently", async () => {
    vi.stubEnv("HYPERION_RELAY_FEE_API_URL", "");

    const body = (await GET().json()) as { feeProviders: unknown };
    expect(body.feeProviders).toEqual({
      readOnly: true,
      methods: {
        relay: {
          provider: "axelar",
          quoteMethod: "estimateITSFee",
          configured: false,
          status: "unconfigured",
        },
        cctp: {
          provider: "circle",
          quoteMethod: "forwardFee",
          configured: true,
          status: "configured",
        },
      },
    });
  });

  it("reports missing cctp configuration independently", async () => {
    vi.stubEnv("HYPERION_CCTP_FEE_API_URL", "");

    const body = (await GET().json()) as { feeProviders: unknown };
    expect(body.feeProviders).toEqual({
      readOnly: true,
      methods: {
        relay: {
          provider: "axelar",
          quoteMethod: "estimateITSFee",
          configured: true,
          status: "configured",
        },
        cctp: {
          provider: "circle",
          quoteMethod: "forwardFee",
          configured: false,
          status: "unconfigured",
        },
      },
    });
  });

  it("reports both methods unconfigured when both endpoints are cleared", async () => {
    vi.stubEnv("HYPERION_RELAY_FEE_API_URL", "");
    vi.stubEnv("HYPERION_CCTP_FEE_API_URL", "");

    const body = (await GET().json()) as { feeProviders: unknown };
    expect(body.feeProviders).toEqual({
      readOnly: true,
      methods: {
        relay: {
          provider: "axelar",
          quoteMethod: "estimateITSFee",
          configured: false,
          status: "unconfigured",
        },
        cctp: {
          provider: "circle",
          quoteMethod: "forwardFee",
          configured: false,
          status: "unconfigured",
        },
      },
    });
  });

  it.each([
    "http://insecure.invalid",
    "not-a-url",
    "https://*.wildcard.invalid",
    "https://user:pass@fee.invalid",
    "https://fee.invalid/v1?token=example",
    "https://fee.invalid/v1#frag",
  ])("treats invalid endpoint %s as unconfigured", async (endpoint) => {
    vi.stubEnv("HYPERION_RELAY_FEE_API_URL", endpoint);
    vi.stubEnv("HYPERION_CCTP_FEE_API_URL", endpoint);

    const body = (await GET().json()) as { feeProviders: unknown };
    expect(body.feeProviders).toEqual({
      readOnly: true,
      methods: {
        relay: {
          provider: "axelar",
          quoteMethod: "estimateITSFee",
          configured: false,
          status: "unconfigured",
        },
        cctp: {
          provider: "circle",
          quoteMethod: "forwardFee",
          configured: false,
          status: "unconfigured",
        },
      },
    });
  });

  it("does not allow NEXT_PUBLIC_ variables to enable an unconfigured server provider", async () => {
    vi.stubEnv("HYPERION_RELAY_FEE_API_URL", "");
    vi.stubEnv("NEXT_PUBLIC_HYPERION_RELAY_FEE_API_URL", "https://public.invalid");

    const body = (await GET().json()) as {
      feeProviders: { methods: { relay: { configured: boolean; status: string } } };
    };
    expect(body.feeProviders.methods.relay.configured).toBe(false);
    expect(body.feeProviders.methods.relay.status).toBe("unconfigured");
  });

  it("keeps endpoints, env var names, and credentials out of the response", async () => {
    vi.stubEnv("HYPERION_CCTP_FEE_API_URL", "https://circle.internal.invalid/v2/fees");
    vi.stubEnv(
      "HYPERION_RELAY_FEE_API_URL",
      "https://demo-user:demo-pass@axelar.internal.invalid/v1?key=demo-secret",
    );
    vi.stubEnv("HYPERION_RELAY_FEE_API_KEY", "relay-demo-value");
    vi.stubEnv("HYPERION_CCTP_FEE_API_KEY", "circle-demo-value");

    const body = (await GET().json()) as unknown;
    const serialized = JSON.stringify(body);
    for (const forbidden of [
      "https://",
      "http://",
      "axelarscan.io",
      "circle.com",
      "internal.invalid",
      "demo-user",
      "demo-pass",
      "demo-secret",
      "relay-demo-value",
      "circle-demo-value",
      "HYPERION_RELAY_FEE_API_URL",
      "HYPERION_CCTP_FEE_API_URL",
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it("exposes only configuration summary keys and no quote or lane usability fields", async () => {
    const body = (await GET().json()) as {
      feeProviders: {
        readOnly: true;
        methods: Record<string, Record<string, unknown>>;
      };
    };
    expect(Object.keys(body.feeProviders).sort()).toEqual(["methods", "readOnly"]);
    expect(Object.keys(body.feeProviders.methods).sort()).toEqual(["cctp", "relay"]);
    for (const entry of Object.values(body.feeProviders.methods)) {
      expect(Object.keys(entry).sort()).toEqual([
        "configured",
        "provider",
        "quoteMethod",
        "status",
      ]);
    }
  });
});

describe("fee provider capability helpers", () => {
  it("summarizes full, partial, and missing configs", () => {
    expect(
      summarizeFeeProviderCapabilities({
        relayEndpoint: "https://relay.example.invalid",
        cctpEndpoint: "https://cctp.example.invalid",
      }),
    ).toEqual({
      readOnly: true,
      methods: {
        relay: {
          provider: "axelar",
          quoteMethod: "estimateITSFee",
          configured: true,
          status: "configured",
        },
        cctp: {
          provider: "circle",
          quoteMethod: "forwardFee",
          configured: true,
          status: "configured",
        },
      },
    });
    expect(
      summarizeFeeProviderCapabilities({
        relayEndpoint: "https://relay.example.invalid",
        cctpEndpoint: null,
      }).methods.cctp,
    ).toEqual({
      provider: "circle",
      quoteMethod: "forwardFee",
      configured: false,
      status: "unconfigured",
    });
    expect(summarizeFeeProviderCapabilities({})).toEqual({
      readOnly: true,
      methods: {
        relay: {
          provider: "axelar",
          quoteMethod: "estimateITSFee",
          configured: false,
          status: "unconfigured",
        },
        cctp: {
          provider: "circle",
          quoteMethod: "forwardFee",
          configured: false,
          status: "unconfigured",
        },
      },
    });
  });

  it("parses valid summaries and rejects malformed payloads or extra keys", () => {
    const valid = summarizeFeeProviderCapabilities({
      relayEndpoint: "https://relay.example.invalid",
      cctpEndpoint: "",
    });
    expect(parseFeeProviderCapabilities(valid)).toEqual(valid);

    expect(parseFeeProviderCapabilities(null)).toBeNull();
    expect(parseFeeProviderCapabilities({ ...valid, readOnly: false })).toBeNull();
    expect(
      parseFeeProviderCapabilities({
        ...valid,
        endpoint: "https://leak.invalid",
      }),
    ).toBeNull();
    expect(
      parseFeeProviderCapabilities({
        readOnly: true,
        methods: {
          relay: {
            provider: "axelar",
            quoteMethod: "estimateITSFee",
            configured: true,
            status: "unconfigured",
          },
          cctp: valid.methods.cctp,
        },
      }),
    ).toBeNull();
    expect(
      parseFeeProviderCapabilities({
        readOnly: true,
        methods: {
          relay: {
            ...valid.methods.relay,
            endpoint: "https://leak.invalid",
          },
          cctp: valid.methods.cctp,
        },
      }),
    ).toBeNull();
  });
});
