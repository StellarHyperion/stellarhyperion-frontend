import { NextResponse } from "next/server";
import { parseAxelarFeeEstimate } from "../../../lib/provider-fee";
import { relayBudget } from "../../../lib/relay-budget";
import {
  feeRequestGuard,
  feeRequestIssue,
  validateFeeRequest,
} from "../../../lib/fee-request-guard";
import { resolveFeeProviderEndpoint } from "../../../lib/fee-provider-capabilities";

// The fee API expects a method in the JSON body. Its /gmp/estimateITSFee path returns help text.
export async function GET(request?: Request) {
  if (request) {
    try {
      // This lane is fixed to one destination, so it accepts no query fields at all.
      validateFeeRequest(request, []);
    } catch (error) {
      return rejectedRequest(error);
    }
  }

  const endpoint = resolveFeeProviderEndpoint("relay");
  if (!endpoint) return unavailableResponse();

  const admission = feeRequestGuard.acquire();
  if ("retryAfter" in admission) {
    return NextResponse.json(
      {
        error: "Fee estimates are busy. Retry after the indicated delay.",
        code: "RATE_LIMITED",
        retryAfter: admission.retryAfter,
      },
      {
        status: 429,
        headers: { "Retry-After": String(admission.retryAfter), "Cache-Control": "no-store" },
      },
    );
  }

  try {
    const signal = request?.signal
      ? AbortSignal.any([request.signal, AbortSignal.timeout(15_000)])
      : AbortSignal.timeout(15_000);
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        method: "estimateITSFee",
        sourceChain: "stellar-2026-q1-2",
        destinationChain: "ethereum-sepolia",
        event: "InterchainTransfer",
      }),
      signal,
      cache: "no-store",
    });
    if (!response.ok) return unavailableResponse();
    const estimate = parseAxelarFeeEstimate(await response.text());
    if (estimate.status === "unavailable") return unavailableResponse();
    if (estimate.status !== "available") return estimateResponse(estimate.status);
    const value = estimate.amount;
    return NextResponse.json(
      {
        amount: String(relayBudget(value)),
        estimatedAmount: String(value),
        token: "XLM",
        decimals: 7,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return unavailableResponse();
  } finally {
    admission.release();
  }
}

function rejectedRequest(error: unknown) {
  return NextResponse.json(
    { error: "Choose a supported fee request.", ...feeRequestIssue(error) },
    { status: 400, headers: { "Cache-Control": "no-store" } },
  );
}

function estimateResponse(status: "incomplete" | "zero") {
  return NextResponse.json(
    {
      error: "Relay gas pricing is unavailable. No transfer can be prepared.",
      diagnostics: { provider: "axelar", estimateStatus: status },
    },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}

function unavailableResponse() {
  return NextResponse.json(
    {
      error: "Relay gas pricing is unavailable. No transfer can be prepared.",
      diagnostics: { provider: "axelar", estimateStatus: "unavailable" },
    },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}
