import assert from "node:assert/strict";
import { mkdir } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

const origin = process.env.HYPERION_BROWSER_URL ?? "http://localhost:3100";
const txHash = "a".repeat(64);
const transferId = "9007199254740993";
const recipient = `0x${"1".repeat(40)}`;
const transfer = {
  id: transferId,
  stage: "attested",
  route: 1,
  origin: {
    chain: "stellar-testnet",
    nonce: "9007199254740993",
    sender: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    token: "USDC:GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
    router: "CROUTER",
    revision: "revision-1",
    symbol: "USDC",
    decimals: 7,
    grossAmount: "9007199254740993",
    fee: "27021597764222",
    netAmount: "8980177656976771",
    block: "123456",
    txHash,
    observedAt: "2026-12-01T00:00:00.000Z",
  },
  destination: {
    token: "0xFd5a146686d16060ef9c595B37C30b248402304c",
    representation: "ITS",
    amount: null,
    symbol: "USDC",
    decimals: 7,
    chain: "sepolia",
    recipient,
    delivered: false,
    block: null,
    txHash: null,
    deliveredAt: null,
  },
  rail: {
    status: "attested",
    railStatus: "attested",
    reference: "candidate-reference",
    attestedAt: "2026-12-01T00:01:00.000Z",
    lastError: null,
  },
  claim: null,
  proofRevision: null,
};

await mkdir(resolve("artifacts"), { recursive: true });
const browser = await chromium.launch(
  process.env.HYPERION_BROWSER_EXECUTABLE
    ? { executablePath: process.env.HYPERION_BROWSER_EXECUTABLE }
    : {},
);
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  await page.addInitScript(() => {
    const instances = [];
    class FixtureEventSource {
      static CONNECTING = 0;
      static OPEN = 1;
      static CLOSED = 2;
      readyState = FixtureEventSource.CONNECTING;
      listeners = new Map();
      constructor(url) {
        this.url = url;
        instances.push(this);
        window.__activityEventSource = this;
        queueMicrotask(() => {
          if (this.readyState === FixtureEventSource.CLOSED) return;
          this.readyState = FixtureEventSource.OPEN;
          this.dispatch("open");
          this.dispatch("rail_transition", {
            transferId: "9007199254740993",
            historyId: "9223372036854775806",
            oldStatus: "pending",
            newStatus: "attested",
            reason: "Backend provider observation",
            railStatus: "attested",
            evidenceReference: "candidate-reference",
            observedAt: "2026-12-01T00:01:00.000Z",
          });
          this.dispatch("transfer_update", window.__activityTransferFixture);
        });
      }
      addEventListener(type, callback) {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), callback]);
      }
      dispatch(type, data) {
        const event = new MessageEvent(type, { data: JSON.stringify(data), lastEventId: "opaque" });
        for (const callback of this.listeners.get(type) ?? []) callback(event);
      }
      close() {
        this.readyState = FixtureEventSource.CLOSED;
        this.closed = true;
      }
    }
    window.__activityEventSources = instances;
    Object.defineProperty(window, "EventSource", {
      configurable: true,
      writable: true,
      value: FixtureEventSource,
    });
  });
  await page.addInitScript((fixture) => {
    window.__activityTransferFixture = fixture;
  }, transfer);
  await page.route("**/v1/transfers/by-tx/**", async (route) => {
    await route.fulfill({ json: transfer, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.route("**/v1/transfers/9007199254740993", async (route) => {
    await route.fulfill({ json: transfer, headers: { "Access-Control-Allow-Origin": "*" } });
  });
  await page.route("https://soroban-testnet.stellar.org/**", async (route) => {
    await route.abort();
  });
  await page.goto(`${origin}/transfers/${txHash}`, { waitUntil: "domcontentloaded" });
  await page.getByRole("heading", { name: "Transaction status" }).waitFor();
  try {
    await page.getByText("Connected to the backend activity stream.").waitFor({ timeout: 8000 });
  } catch (error) {
    console.log("activity page text:", await page.locator("body").innerText());
    console.log(
      "stream instances:",
      await page.evaluate(() => window.__activityEventSources.length),
    );
    throw error;
  }
  await page.getByText("Backend provider observation").waitFor();
  await page.getByText("Delivery proof: unresolved").waitFor();
  const streamUrl = await page.evaluate(() => window.__activityEventSource?.url);
  assert.match(streamUrl, new RegExp(`/v1/transfers/${transferId}/stream\\?schemaVersion=1\\.1`));
  await page
    .getByRole("region", { name: "Live backend activity" })
    .screenshot({ path: resolve("artifacts/issue-109-live-activity.png") });

  await page.evaluate(() => {
    const source = window.__activityEventSource;
    source.readyState = EventSource.CONNECTING;
    source.dispatch("error");
    source.dispatch("error");
    source.dispatch("error");
  });
  await page
    .getByText("Live stream unavailable. Refreshing indexed activity by polling.")
    .waitFor();
  assert.equal(await page.evaluate(() => window.__activityEventSource.closed), true);
  console.log(
    "Activity streaming browser smoke passed; screenshot saved to artifacts/issue-109-live-activity.png",
  );
} finally {
  await browser.close();
}
