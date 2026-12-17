import { fetchWithDeadline } from "../../../lib/provider-request";
import { NextResponse } from "next/server";
import { feeRouteCapabilityResponse } from "../../../lib/runtime-capabilities";
import { destinationFor } from "../../../config/testnet";
import { parseProviderFeeAmount } from "../../../lib/provider-fee";
import { relayBudget } from "../../../lib/relay-budget";

export async function GET(request: Request) {
  let url: URL;
  try {
    url = validateFeeRequest(request, ["destination"]);
  } catch {
    return NextResponse.json(
      { error: "Choose a supported fee request.", code: "BAD_REQUEST" },
      { status: 400, headers: { "Cache-Control": "no-store" } },
    );
  }
  const admission = feeRequestGuard.acquire();
  if ("retryAfter" in admission)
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
    const body: unknown = await response.json();
    if (!response.ok) return unavailableResponse();
    if (!Array.isArray(body)) return estimateResponse("incomplete");
    const fee = body.find(
      (item: unknown): item is Record<string, unknown> => {
        if (!item || typeof item !== "object") return false;
        const entry = item as Record<string, unknown>;
        return (
          entry.finalityThreshold === 2000 &&
          entry.minimumFee === 0 &&
          typeof entry.forwardFee === "object" &&
          entry.forwardFee !== null
        );
      },
    );
    if (!fee) return estimateResponse("incomplete");
    const estimate = parseProviderFeeAmount(
      (fee.forwardFee as Record<string, unknown>).med,
    );
    if (estimate.status !== "available") return estimateResponse(estimate.status);
    const estimatedAmount = estimate.amount * 10n;
    return NextResponse.json(
      {
        amount: String(relayBudget(estimatedAmount)),
        estimatedAmount: String(estimatedAmount),
        token: "USDC",
        decimals: 7,
        finality: 2000,
      },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    return unavailableResponse();
  }
}

function estimateResponse(status: "incomplete" | "zero") {
  return NextResponse.json(
    {
      error: "Circle forwarding pricing is unavailable. Try again later.",
      diagnostics: { provider: "circle", estimateStatus: status },
    },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}

function unavailableResponse() {
  return NextResponse.json(
    {
      error: "Circle forwarding pricing is unavailable. Try again later.",
      diagnostics: { provider: "circle", estimateStatus: "unavailable" },
    },
    { status: 503, headers: { "Cache-Control": "no-store" } },
  );
}
