export type FeeProviderKey = "relay" | "cctp";
export type FeeProviderName = "axelar" | "circle";
export type FeeQuoteMethod = "estimateITSFee" | "forwardFee";
export type FeeProviderConfigStatus = "configured" | "unconfigured";

export interface FeeProviderCapability {
  readonly provider: FeeProviderName;
  readonly quoteMethod: FeeQuoteMethod;
  readonly configured: boolean;
  readonly status: FeeProviderConfigStatus;
}

export interface FeeProviderCapabilitySummary {
  readonly readOnly: true;
  readonly methods: Readonly<Record<FeeProviderKey, FeeProviderCapability>>;
}

export interface FeeProviderServerConfig {
  readonly relayEndpoint?: string | null;
  readonly cctpEndpoint?: string | null;
}

const DEFAULT_ENDPOINTS: Readonly<Record<FeeProviderKey, string>> = {
  relay: "https://testnet.api.gmp.axelarscan.io",
  cctp: "https://iris-api-sandbox.circle.com/v2/burn/USDC/fees",
};

const ENDPOINT_ENV_KEYS: Readonly<Record<FeeProviderKey, string>> = {
  relay: "HYPERION_RELAY_FEE_API_URL",
  cctp: "HYPERION_CCTP_FEE_API_URL",
};

const MAX_ENDPOINT_LENGTH = 2048;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function hasExactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const keys = Object.keys(value);
  return keys.length === expected.length && expected.every((key) => keys.includes(key));
}

function normalizeServerEndpoint(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_ENDPOINT_LENGTH) return null;
  let url: URL;
  try {
    url = new URL(trimmed);
  } catch {
    return null;
  }
  if (
    url.protocol !== "https:" ||
    url.hostname.includes("*") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    return null;
  }
  return url.toString().replace(/\/$/, "");
}

export function resolveFeeProviderEndpoint(
  key: FeeProviderKey,
  env: Readonly<Record<string, string | undefined>> = process.env,
): string | null {
  const envKey = ENDPOINT_ENV_KEYS[key];
  if (!Object.prototype.hasOwnProperty.call(env, envKey)) {
    return normalizeServerEndpoint(DEFAULT_ENDPOINTS[key]);
  }
  return normalizeServerEndpoint(env[envKey]);
}

export function summarizeFeeProviderCapabilities(
  config: FeeProviderServerConfig,
): FeeProviderCapabilitySummary {
  const relayConfigured = normalizeServerEndpoint(config.relayEndpoint) !== null;
  const cctpConfigured = normalizeServerEndpoint(config.cctpEndpoint) !== null;
  return {
    readOnly: true,
    methods: {
      relay: {
        provider: "axelar",
        quoteMethod: "estimateITSFee",
        configured: relayConfigured,
        status: relayConfigured ? "configured" : "unconfigured",
      },
      cctp: {
        provider: "circle",
        quoteMethod: "forwardFee",
        configured: cctpConfigured,
        status: cctpConfigured ? "configured" : "unconfigured",
      },
    },
  };
}

export function getFeeProviderCapabilities(
  env: Readonly<Record<string, string | undefined>> = process.env,
): FeeProviderCapabilitySummary {
  return summarizeFeeProviderCapabilities({
    relayEndpoint: resolveFeeProviderEndpoint("relay", env),
    cctpEndpoint: resolveFeeProviderEndpoint("cctp", env),
  });
}

function parseProviderCapability(
  value: unknown,
  expectedProvider: FeeProviderName,
  expectedQuoteMethod: FeeQuoteMethod,
): FeeProviderCapability | null {
  if (!isPlainObject(value)) return null;
  if (!hasExactKeys(value, ["provider", "quoteMethod", "configured", "status"])) return null;
  if (value.provider !== expectedProvider || value.quoteMethod !== expectedQuoteMethod) return null;
  if (typeof value.configured !== "boolean") return null;
  const expectedStatus: FeeProviderConfigStatus = value.configured ? "configured" : "unconfigured";
  if (value.status !== expectedStatus) return null;
  return {
    provider: expectedProvider,
    quoteMethod: expectedQuoteMethod,
    configured: value.configured,
    status: expectedStatus,
  };
}

export function parseFeeProviderCapabilities(value: unknown): FeeProviderCapabilitySummary | null {
  if (!isPlainObject(value)) return null;
  if (!hasExactKeys(value, ["readOnly", "methods"])) return null;
  if (value.readOnly !== true) return null;
  if (!isPlainObject(value.methods)) return null;
  if (!hasExactKeys(value.methods, ["relay", "cctp"])) return null;
  const relay = parseProviderCapability(value.methods.relay, "axelar", "estimateITSFee");
  const cctp = parseProviderCapability(value.methods.cctp, "circle", "forwardFee");
  if (!relay || !cctp) return null;
  return {
    readOnly: true,
    methods: { relay, cctp },
  };
}
