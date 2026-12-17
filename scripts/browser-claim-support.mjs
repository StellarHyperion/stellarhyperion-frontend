import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";

// Claim support opens the documented GitHub support path with only public claim and network
// context. Nothing is sent to GitHub automatically. Run a local Next server first.
const origin = (process.env.HYPERION_BROWSER_URL ?? "http://127.0.0.1:3100").replace(/\/$/, "");
const executablePath = process.env.HYPERION_BROWSER_EXECUTABLE;
const deployment = JSON.parse(
  await readFile(new URL("../src/config/testnet-deployment.json", import.meta.url), "utf8"),
);
const stellar = deployment.networks["stellar-testnet"];
const account = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
const claimKey = "hyperion.testnet.pending-claim-settlement";
const checkpoint = {
  router: stellar.router,
  account,
  chain: "stellar-testnet",
  deploymentHash: stellar.wasmHashes.router,
  claimId: "9007199254740993",
  recipient: stellar.treasury,
  token: stellar.tokens.USDC.sacId,
  amount: "10000001",
  txHash: "c".repeat(64),
};
const browser = await chromium.launch(executablePath ? { executablePath } : {});
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const errors = [];
  const githubRequests = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (new URL(request.url()).hostname.endsWith("github.com")) githubRequests.push(request.url());
  });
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

  await page.goto(`${origin}/recover`, { waitUntil: "domcontentloaded" });
  const section = page.getByRole("region", { name: "Claim support" });
  await section.waitFor({ timeout: 60_000 });
  await expect(section).toContainText("no verified public claim ID yet on Stellar Testnet");
  const emptyLink = section.getByRole("link", { name: "Open claim support on GitHub" });
  const emptyHref = new URL(await emptyLink.getAttribute("href"));
  assert.equal(
    `${emptyHref.origin}${emptyHref.pathname}`,
    "https://github.com/StellarHyperion/stellarhyperion-frontend/issues/new",
  );
  assert.equal(emptyHref.searchParams.get("template"), "bug_report.yml");
  assert.equal(emptyHref.searchParams.get("title"), "Claim support: Stellar Testnet");
  assert.equal(emptyHref.searchParams.has("body"), false);
  assert.equal(await section.getByRole("link").getAttribute("target"), "_blank");

  await page.evaluate(
    ([key, value]) => {
      localStorage.setItem(key, value);
      window.dispatchEvent(new Event("hyperion:pending-claim-settlement"));
    },
    [claimKey, JSON.stringify(checkpoint)],
  );
  await expect(section).toContainText("public claim ID 9007199254740993 on Stellar Testnet", {
    timeout: 15_000,
  });
  const href = new URL(await emptyLink.getAttribute("href"));
  assert.equal(
    href.searchParams.get("title"),
    "Claim support: claim 9007199254740993 on Stellar Testnet",
  );
  for (const privateValue of [
    stellar.treasury,
    checkpoint.txHash,
    stellar.router,
    stellar.tokens.USDC.sacId,
    checkpoint.deploymentHash,
    checkpoint.amount,
  ]) {
    assert.equal(
      href.href.includes(privateValue),
      false,
      "support link must not include private data",
    );
    assert.equal(
      (await section.innerText()).includes(privateValue),
      false,
      "support text must not include private data",
    );
  }
  assert.deepEqual(githubRequests, [], "no GitHub request may happen without a user click");
  assert.deepEqual(errors, []);
  console.log(
    "Claim support shows only the verified public claim ID 9007199254740993 and Stellar Testnet, and sent no GitHub request.",
  );
} finally {
  await browser.close();
}
