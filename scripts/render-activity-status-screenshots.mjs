/**
 * Renders the Activity list and Transfer Detail pages from fixture records and
 * saves screenshots for docs/images.
 *
 * Run from the repo root with the dev server on port 3000:
 *   node scripts/render-activity-status-screenshots.mjs
 *
 * Every API response is served from the fixture below, so no indexer or wallet
 * extension is required and the output is deterministic.
 *
 * The application must build first. As of this writing the tree does not build, so
 * this script currently captures the error page instead of the Activity UI; do
 * not commit images from a run that shows the error page. See the "Missing
 * screenshots" section of docs/activity-statuses.md for the exact page state
 * each file must show.
 */
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

const origin = process.env.HYPERION_BROWSER_URL ?? "http://localhost:3000";
const outDir = resolve("docs/images");

const SOURCE_HASH = "a".repeat(64);
const DEST_HASH = "b".repeat(64);
const PROVIDER_REF = "https://testnet.axelarscan.io/gmp/" + "c".repeat(64);
const RECIPIENT = "0x" + "1".repeat(40);
const DEST_TOKEN = "0x" + "2".repeat(40);
const USDC_STELLAR = "USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

function transfer(overrides) {
  return {
    id: "9007199254740993",
    stage: "delivered",
    route: 1,
    origin: {
      chain: "stellar-testnet",
      nonce: "9007199254740993",
      sender: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
      token: USDC_STELLAR,
      router: "CROUTER",
      revision: "revision-1",
      symbol: "USDC",
      decimals: 7,
      grossAmount: "10000000",
      fee: "30000",
      netAmount: "9970000",
      block: "123456",
      txHash: SOURCE_HASH,
      observedAt: "2026-12-01T00:00:00.000Z",
      ...overrides.origin,
    },
    destination: {
      chain: "sepolia",
      recipient: RECIPIENT,
      token: DEST_TOKEN,
      symbol: "USDC",
      decimals: 6,
      amount: "997000",
      delivered: true,
      block: "200",
      txHash: DEST_HASH,
      deliveredAt: "2026-12-01T00:00:05.000Z",
      ...overrides.destination,
    },
    rail: {
      status: "attested",
      railStatus: "attested",
      reference: PROVIDER_REF,
      attestedAt: "2026-12-01T00:00:02.000Z",
      lastError: null,
    },
    claim: null,
    proofRevision: null,
    ...overrides,
  };
}

const VERIFIED_PAYLOAD = {
  status: "verified",
  evidenceStatus: "canonical",
  providerExecutionSufficient: false,
  destinationReceipt: {
    canonical: true,
    status: "success",
    transactionHash: DEST_HASH,
    blockNumber: "200",
    blockHash: "d".repeat(64),
    lastRevalidatedAt: "2026-12-01T00:05:00.000Z",
  },
  tokenPayment: {
    token: DEST_TOKEN,
    recipient: RECIPIENT,
    amount: "997000",
    exactMatch: true,
  },
  tokenManagerMapping: {
    verified: true,
    proofBlockNumber: 200,
    proofBlockHash: "e".repeat(64),
  },
  command: { id: "f".repeat(64), executionTransaction: DEST_HASH },
  checks: {
    commandIdentityMatched: true,
    successfulDestinationReceipt: true,
    receiptCanonical: true,
    tokenManagerScopedToProofBlock: true,
    exactErc20PaymentMatched: true,
  },
};

const CANDIDATE_PAYLOAD = {
  ...VERIFIED_PAYLOAD,
  status: "candidate",
  checks: {
    commandIdentityMatched: true,
    successfulDestinationReceipt: true,
    receiptCanonical: true,
    tokenManagerScopedToProofBlock: true,
    exactErc20PaymentMatched: false,
  },
};

const PAGES = {
  // A verified record first, then a candidate-only record, so the list shows both.
  "offset:0": {
    transfers: [
      transfer({
        origin: { txHash: SOURCE_HASH },
        destination: { txHash: DEST_HASH, delivered: true },
        rail: { reference: PROVIDER_REF },
      }),
      transfer({
        id: "9007199254740994",
        origin: { txHash: "1".repeat(64) },
        destination: {
          txHash: null,
          delivered: false,
          amount: null,
          block: null,
          deliveredAt: null,
        },
        rail: { reference: null, status: "pending", railStatus: "pending" },
      }),
    ],
    limit: 20,
    offset: 0,
    count: 2,
    hasMore: false,
  },
};

const DETAIL = {
  verified: transfer({ origin: { txHash: SOURCE_HASH }, destination: { txHash: DEST_HASH } }),
  candidate: transfer({
    id: "9007199254740994",
    origin: { txHash: "1".repeat(64) },
    destination: { txHash: DEST_HASH, delivered: true },
    rail: { reference: PROVIDER_REF, status: "attested", railStatus: "attested" },
  }),
  failed: transfer({
    id: "9007199254740995",
    stage: "failed",
    origin: { txHash: "2".repeat(64) },
    destination: { txHash: null, delivered: false, amount: null, block: null, deliveredAt: null },
    rail: { reference: null, status: "failed", railStatus: "failed" },
  }),
};

const executablePath = process.env.CHROMIUM_PATH ?? "/usr/bin/chromium";
const browser = await chromium.launch({ executablePath });
mkdirSync(outDir, { recursive: true });

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1200 } });
  await page.route("**/v1/transfers*", async (route) => {
    const url = new URL(route.request().url());
    const key = url.searchParams.has("cursor")
      ? `cursor:${url.searchParams.get("cursor")}`
      : `offset:${url.searchParams.get("offset") ?? "0"}`;
    const payload = PAGES[key] ?? PAGES["offset:0"];
    await route.fulfill({ json: payload, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.route("**/v1/transfers/by-tx/**", async (route) => {
    const hash = decodeURIComponent(new URL(route.request().url()).pathname.split("/").pop() ?? "");
    const match = Object.values(DETAIL).find((record) => record.origin.txHash === hash);
    await route.fulfill({
      json: match ?? DETAIL.verified,
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.route("**/v1/transfers/*/evidence", async (route) => {
    const hash = new URL(route.request().url()).pathname.split("/").pop() ?? "";
    const payload =
      hash === "1".repeat(64) || hash === "2".repeat(64) ? CANDIDATE_PAYLOAD : VERIFIED_PAYLOAD;
    await route.fulfill({
      json: payload,
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.route("https://soroban-testnet.stellar.org/**", async (route) => {
    await route.abort();
  });

  // 1. Activity list with a verified record and a pending record.
  await page.goto(`${origin}/transfers`, { waitUntil: "domcontentloaded" });
  await page
    .getByText(/Evidence timeline|Source transaction/i)
    .first()
    .waitFor({ timeout: 10000 })
    .catch(() => {});
  await page.waitForTimeout(1500);
  await page.screenshot({ path: resolve(outDir, "activity-statuses-list.png"), fullPage: true });

  // 2. Detail for the verified record.
  await page.goto(`${origin}/transfers/${SOURCE_HASH}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2000);
  await page.screenshot({
    path: resolve(outDir, "activity-statuses-detail-verified.png"),
    fullPage: true,
  });

  // 3. Detail for the candidate-only record.
  await page.goto(`${origin}/transfers/${"1".repeat(64)}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2000);
  await page.screenshot({
    path: resolve(outDir, "activity-statuses-detail-candidate.png"),
    fullPage: true,
  });

  // 4. Detail for the failed record.
  await page.goto(`${origin}/transfers/${"2".repeat(64)}`, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2000);
  await page.screenshot({
    path: resolve(outDir, "activity-statuses-detail-failed.png"),
    fullPage: true,
  });
} finally {
  await browser.close();
}

console.log("Activity status screenshots written to docs/images");
