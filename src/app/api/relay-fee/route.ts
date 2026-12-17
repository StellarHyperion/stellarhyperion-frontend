import { fetchWithDeadline } from "../../../lib/provider-request";
import { DESTINATIONS } from "../../../config/testnet";
import { NextResponse } from "next/server";
import { parseAxelarFeeEstimate } from "../../../lib/provider-fee";
import { relayBudget } from "../../../lib/relay-budget";
// The fee API expects a method in the JSON body. Its /gmp/estimateITSFee path returns help text.
export async function GET() {
  try {
    const response = await fetch("https://testnet.api.gmp.axelarscan.io", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        method: "estimateITSFee",
        sourceChain: "stellar-2026-q1-2",
        destinationChain: "ethereum-sepolia",
        event: "InterchainTransfer",
      }),
      signal: AbortSignal.timeout(15_000),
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
  const cooldown = providerFeeCooldown.remaining("relay");
  if (cooldown > 0) {
    admission.release();
    return NextResponse.json(
      {
        error: "Live provider pricing is cooling down. No transfer can be prepared.",
        code: "RATE_LIMITED",
        retryAfter: cooldown,
      },
      { status: 429, headers: { "Retry-After": String(cooldown), "Cache-Control": "no-store" } },
    );
  }
  try {
    const quote = await loadRelayFee(
      `axelar:XLM:${relayDestination.key}:${relayDestination.axelarName}`,
      async () => {
        const response = await fetchWithDeadline("https://testnet.api.gmp.axelarscan.io", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            method: "estimateITSFee",
            sourceChain: "stellar-2026-q1-2",
            destinationChain: "ethereum-sepolia",
            event: "InterchainTransfer",
          }),
          cache: "no-store",
        });
        if (response.status === 429 || response.status === 503) {
          const retryAfter = providerFeeCooldown.block(
            "relay",
            response.headers.get("retry-after"),
          );
          await response.body?.cancel();
          throw new Error(`Provider fee cooldown: ${retryAfter}`);
        }
        const value = (await readFeeResponse(response)).trim().replace(/^"(\d+)"$/, "$1");
        if (!response.ok || value.length > 39 || !/^\d+$/.test(value) || BigInt(value) <= 0n)
          throw new Error("Invalid gas estimate");
        return validateProviderFee(
          {
            amount: String(relayBudget(BigInt(value))),
            estimatedAmount: value,
            token: "XLM",
            decimals: 7,
            destination: "ethereum-sepolia",
            provider: "Axelar ITS",
            ...feeObservation(),
            lane: { source: "stellar-testnet", destination: "ethereum-sepolia", route: 1 },
          },
          { token: "XLM", destination: "ethereum-sepolia" },
        );
      },
    );
    return NextResponse.json(quote, { headers: { "Cache-Control": "no-store" } });
  } catch {
    const retryAfter = providerFeeCooldown.remaining("relay");
    if (retryAfter > 0)
      return NextResponse.json(
        {
          error: "Live provider pricing is cooling down. No transfer can be prepared.",
          code: "RATE_LIMITED",
          retryAfter,
        },
        {
          status: 429,
          headers: { "Retry-After": String(retryAfter), "Cache-Control": "no-store" },
        },
      );
    return NextResponse.json(
      { error: "Relay gas pricing is unavailable. No transfer can be prepared." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  } finally {
    admission.release();
  }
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
