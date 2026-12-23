import { NextResponse } from "next/server";
import { DEPLOYMENT_IDENTITY } from "../../../config/testnet";
import { getFeeProviderCapabilities } from "../../../lib/fee-provider-capabilities";

export const dynamic = "force-dynamic";
export const revalidate = 0;

export function GET(): Response {
  return NextResponse.json(
    {
      identity: DEPLOYMENT_IDENTITY,
      feeProviders: getFeeProviderCapabilities(),
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
