import { NextResponse } from "next/server";
import { destinationFor } from "../../../config/testnet";
import { parseProviderFeeAmount } from "../../../lib/provider-fee";
import { relayBudget } from "../../../lib/relay-budget";

export async function GET(request: Request) {
  let domain: number;
  try {
    domain = destinationFor(new URL(request.url).searchParams.get("destination") ?? "").cctpDomain;
  } catch {
    return NextResponse.json({ error: "Choose a supported destination testnet." }, { status: 400 });
  }
  try {
    const response = await fetch(
      `https://iris-api-sandbox.circle.com/v2/burn/USDC/fees/27/${domain}?forward=true`,
      {
        signal: AbortSignal.timeout(15000),
        cache: "no-store",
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
