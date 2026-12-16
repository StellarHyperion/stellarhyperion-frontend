import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

// Same transaction hash transitions from candidate destination evidence to verified evidence.
// Run a local Next server first. Reads only; never signs or submits.
const origin = (process.env.HYPERION_BROWSER_URL ?? "http://127.0.0.1:3100").replace(/\/$/, "");
const executablePath = process.env.HYPERION_BROWSER_EXECUTABLE;
const sourceHash = "a".repeat(64);
const destinationHash = `0x${"b".repeat(64)}`;
const explorerUrl = `https://sepolia.etherscan.io/tx/${encodeURIComponent(destinationHash)}`;
const record = (verified) => ({
  id: "1",
  stage: verified ? "delivered" : "delivering",
  route: 0,
  origin: {
    chain: "stellar-testnet",
    nonce: "1",
    sender: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    token: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
    grossAmount: "1000000",
    fee: "1000",
    netAmount: "999000",
    block: "1",
    txHash: sourceHash,
    observedAt: "2026-12-01T00:00:00Z",
  },
  destination: {
    chain: "sepolia",
    recipient: `0x${"1".repeat(40)}`,
    delivered: verified,
    block: verified ? "2" : null,
    txHash: destinationHash,
    amount: verified ? "997000" : null,
    decimals: 6,
    symbol: "USDC",
    token: `0x${"2".repeat(40)}`,
    deliveredAt: verified ? "2026-12-01T00:02:00Z" : null,
  },
  rail: {
    status: "candidate",
    railStatus: "pending",
    reference: null,
    attestedAt: null,
    lastError: null,
  },
  claim: null,
});
const browser = await chromium.launch(executablePath ? { executablePath } : {});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let verified = false;
  await page.route("**/*", async (route) => {
    const request = route.request();
    if (request.method() !== "POST") return route.continue();
    let payload = null;
    try {
      payload = request.postDataJSON();
    } catch {
      payload = null;
    }
    if (payload?.method === "getNetwork") {
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: payload.id,
          result: {
            friendbotUrl: "https://friendbot.stellar.org/",
            passphrase: "Test SDF Network ; September 2015",
            protocolVersion: 23,
          },
        }),
      });
    }
    if (payload?.method === "getTransaction") {
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: payload.id,
          result: {
            status: "NOT_FOUND",
            latestLedger: 2,
            latestLedgerCloseTime: "2026-01-01T00:00:00Z",
            oldestLedger: 1,
            oldestLedgerCloseTime: "2026-01-01T00:00:00Z",
            ledger: 2,
            createdAt: "2026-01-01T00:00:00Z",
            applicationOrder: 1,
            feeBump: false,
            envelopeXdr: "",
            resultXdr: "",
            resultMetaXdr: "",
          },
        }),
      });
    }
    if (payload?.method) {
      return route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: payload.id,
          error: { code: -32601, message: "Fixture read is unavailable" },
        }),
      });
    }
    return route.continue();
  });
  // Registered last so it is evaluated before the catch-all route above.
  await page.route("**/v1/transfers/by-tx/*", (route) => route.fulfill({ json: record(verified) }));

  const url = `${origin}/transfers/${sourceHash}`;
  await page.goto(url, { waitUntil: "domcontentloaded" });
  const indexed = page.getByRole("region", { name: "Indexed transfer status" });
  await indexed.waitFor({ timeout: 60_000 });
  await expect(indexed.getByText("Status: destination pending")).toBeVisible();
  await expect(indexed.getByText("Delivery proof: unresolved")).toBeVisible();
  const candidateLinks = indexed.getByRole("link", {
    name: "View candidate destination transaction (not verified)",
  });
  assert.equal(
    await candidateLinks.count(),
    2,
    "timeline and detail destination links are qualified",
  );
  for (const link of await candidateLinks.all())
    assert.equal(await link.getAttribute("href"), explorerUrl);
  await expect(
    indexed.getByText(
      "Candidate destination reference only. Matching delivery evidence is not verified.",
    ),
  ).toBeVisible();
  assert.equal(
    await indexed.getByRole("link", { name: "View verified destination transaction" }).count(),
    0,
  );
  const evidence = indexed.getByRole("region", { name: "Source and destination evidence" });
  await expect(evidence.getByText("candidate", { exact: true })).toBeVisible();

  // The same hash becomes verified when matching destination delivery evidence arrives.
  verified = true;
  await page.reload({ waitUntil: "domcontentloaded" });
  await indexed.waitFor({ timeout: 60_000 });
  const verifiedLinks = indexed.getByRole("link", {
    name: "View verified destination transaction",
  });
  await expect(verifiedLinks).toHaveCount(2);
  for (const link of await verifiedLinks.all())
    assert.equal(await link.getAttribute("href"), explorerUrl);
  assert.equal(
    await indexed
      .getByRole("link", { name: "View candidate destination transaction (not verified)" })
      .count(),
    0,
  );
  await expect(indexed.getByText("Delivery proof: delivered")).toBeVisible();
  assert.equal(
    await indexed
      .getByText(
        "Candidate destination reference only. Matching delivery evidence is not verified.",
      )
      .count(),
    0,
  );
  await expect(evidence.getByText("verified", { exact: true })).toBeVisible();
  assert.deepEqual(errors, []);
  console.log(
    `The same hash ${destinationHash} changed from candidate wording to verified wording after matching evidence arrived.`,
  );
} finally {
  await browser.close();
}
