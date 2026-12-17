import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

// Two browser fixtures: asset search results and wallet holdings finish in opposite orders.
// Run a local Next server first. Reads only; never signs or submits.
const origin = process.env.HYPERION_BROWSER_URL ?? "http://127.0.0.1:3100";
const executablePath = process.env.HYPERION_BROWSER_EXECUTABLE;
const account = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const issuerA = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";
const issuerB = "GDXRQQETEZHGRJTE3U7DYGIWGGYGMM6EAS5NWGPGN2WXFXZYZ6QZIANA";
const searchedAssets = [
  { asset_code: "TST", asset_issuer: issuerA },
  { asset_code: "TST", asset_issuer: issuerB },
];
const walletBalances = [
  { asset_type: "native", balance: "100.0000000" },
  {
    asset_type: "credit_alphanum4",
    asset_code: "TST",
    asset_issuer: issuerB,
    balance: "20.0000000",
    is_authorized: true,
  },
  {
    asset_type: "credit_alphanum4",
    asset_code: "TST",
    asset_issuer: issuerA,
    balance: "10.0000000",
    is_authorized: true,
  },
];
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const browser = await chromium.launch(executablePath ? { executablePath } : {});

async function runFixture(order) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const errors = [];
  const arrivals = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript((address) => {
    window.freighter = true;
    window.addEventListener("message", ({ data }) => {
      if (data?.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
      const response = { source: "FREIGHTER_EXTERNAL_MSG_RESPONSE", messagedId: data.messageId };
      if (data.type === "REQUEST_CONNECTION_STATUS") response.isConnected = true;
      else if (["REQUEST_ACCESS", "REQUEST_PUBLIC_KEY"].includes(data.type)) {
        response.address = address;
        response.publicKey = address;
      } else if (["REQUEST_NETWORK", "REQUEST_NETWORK_DETAILS"].includes(data.type)) {
        response.network = "TESTNET";
        response.networkPassphrase = "Test SDF Network ; September 2015";
      } else return;
      window.postMessage(response, window.location.origin);
    });
  }, account);
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "POST") {
      let payload = null;
      try {
        payload = request.postDataJSON();
      } catch {
        payload = null;
      }
      if (payload?.method === "getNetwork") {
        await route.fulfill({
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
        return;
      }
      if (payload?.method === "getTransaction") {
        await route.fulfill({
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
        return;
      }
      if (payload?.method) {
        await route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: payload.id,
            error: { code: -32601, message: "Fixture read is unavailable" },
          }),
        });
        return;
      }
    }
    if (url.hostname === "horizon-testnet.stellar.org") {
      if (url.pathname === `/accounts/${account}`) {
        // Balances finish last when search results finish first.
        if (order === "search-first") await wait(5000);
        arrivals.push("balances");
        await route.fulfill({
          json: {
            balances: walletBalances,
            subentry_count: 2,
            num_sponsoring: 0,
            num_sponsored: 0,
          },
        });
        return;
      }
      if (url.pathname === "/ledgers") {
        await route.fulfill({
          json: {
            _embedded: {
              records: [{ base_reserve_in_stroops: 5000000, base_fee_in_stroops: 100 }],
            },
          },
        });
        return;
      }
      if (url.pathname === "/assets") {
        // Search results finish last when wallet holdings finish first.
        if (order === "balances-first") await wait(3000);
        arrivals.push("results");
        await route.fulfill({ json: { _embedded: { records: searchedAssets } } });
        return;
      }
    }
    await route.continue();
  });

  await page.goto(origin, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Bridge assets" }).waitFor({ timeout: 60_000 });
  await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
  const walletDialog = page.getByRole("dialog", { name: "Connect a Stellar wallet" });
  await walletDialog.getByRole("button", { name: "Freighter", exact: true }).click();
  await page.getByRole("button", { name: "Open wallet portfolio" }).waitFor();
  if (order === "balances-first") {
    await expect.poll(() => arrivals.includes("balances")).toBe(true);
  }
  await page.getByRole("button", { name: "Choose source token", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Choose a token" });
  await dialog.getByLabel("Search Stellar assets").fill("TST");
  const options = dialog.locator("button[aria-pressed]");
  await expect(options).toHaveCount(2, { timeout: 20_000 });
  await expect(dialog.locator("details")).toHaveCount(2);
  const beforeBalances = [];
  for (let index = 0; index < 2; index++) {
    await dialog.locator("details").nth(index).locator("summary").click();
    beforeBalances.push(
      await dialog.locator("details").nth(index).locator("dd").first().innerText(),
    );
  }
  assert.deepEqual(beforeBalances, [issuerA, issuerB]);
  // Both orders finish with the same two canonical rows.
  await expect(options.nth(0)).toContainText("10.0000000", { timeout: 20_000 });
  await expect(options.nth(1)).toContainText("20.0000000", { timeout: 20_000 });
  const rows = [];
  for (let index = 0; index < 2; index++) {
    const text = await options.nth(index).innerText();
    assert.match(text, /TST/);
    rows.push({
      issuer: await dialog.locator("details").nth(index).locator("dd").first().innerText(),
      balance: text.includes("10.0000000")
        ? "10.0000000"
        : text.includes("20.0000000")
          ? "20.0000000"
          : "missing",
    });
  }
  assert.deepEqual(rows, [
    { issuer: issuerA, balance: "10.0000000" },
    { issuer: issuerB, balance: "20.0000000" },
  ]);
  assert.equal(await options.count(), 2, "duplicate display symbols must stay one row per issuer");
  const firstKind = order === "search-first" ? "results" : "balances";
  assert.equal(
    arrivals[0],
    firstKind,
    `expected ${firstKind} to finish first, saw ${arrivals.join(",")}`,
  );
  assert.deepEqual(errors, []);
  console.log(
    `${order}: ${arrivals.slice(0, 2).join(" then ")}; two canonical TST rows annotated with 10.0000000 and 20.0000000.`,
  );
  await page.close();
  return rows;
}

try {
  const searchFirst = await runFixture("search-first");
  const balancesFirst = await runFixture("balances-first");
  assert.deepEqual(searchFirst, balancesFirst);
  console.log("Both arrival orders produced the same canonical rows and balances.");
} finally {
  await browser.close();
}
