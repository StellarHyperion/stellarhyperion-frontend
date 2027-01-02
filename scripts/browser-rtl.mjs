import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { chromium, firefox } from "@playwright/test";

// Run a local Next server first. This smoke check performs reads only and never signs.
const origin = process.env.HYPERION_BROWSER_URL ?? "http://127.0.0.1:3100";
const engine = process.env.HYPERION_BROWSER ?? "chromium";
if (engine !== "chromium" && engine !== "firefox")
  throw new Error("Choose chromium or firefox for HYPERION_BROWSER.");
const executablePath = process.env.HYPERION_BROWSER_EXECUTABLE;
const deployment = JSON.parse(
  await readFile(new URL("../src/config/testnet-deployment.json", import.meta.url), "utf8"),
);
const router =
  process.env.NEXT_PUBLIC_STELLAR_ROUTER?.trim() || deployment.networks["stellar-testnet"].router;
const browser = await { chromium, firefox }[engine].launch(
  executablePath ? { executablePath } : {},
);
const artifactsDir = process.env.HYPERION_BROWSER_ARTIFACTS?.trim() || null;
async function capture(page, name) {
  if (!artifactsDir) return;
  await mkdir(artifactsDir, { recursive: true, mode: 0o700 });
  await page.screenshot({ path: path.join(artifactsDir, `${name}.png`), fullPage: true });
}
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Bridge assets" }).waitFor();
  await page.evaluate(() => {
    document.documentElement.dir = "rtl";
  });
  const rtlRecipient = page.getByLabel("Recipient on Ethereum Sepolia");
  assert.equal(await rtlRecipient.getAttribute("dir"), "ltr");
  const rtlRecipientAddress = `0x${"a1".repeat(20)}`;
  await rtlRecipient.fill(rtlRecipientAddress);
  assert.strictEqual(await rtlRecipient.inputValue(), rtlRecipientAddress);
  assert.equal(await rtlRecipient.evaluate((node) => getComputedStyle(node).direction), "ltr");
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    false,
    "RTL bridge form has no horizontal overflow",
  );
  await capture(page, "rtl-bridge-form");

  await page.getByRole("button", { name: "Choose destination network and token" }).click();
  const rtlDestination = page.getByRole("dialog", { name: "Choose a destination" });
  await rtlDestination.waitFor();
  assert.equal(await rtlDestination.evaluate((node) => getComputedStyle(node).direction), "rtl");
  const rtlEthereum = rtlDestination.getByRole("button", { name: /Ethereum Sepolia/ });
  const rtlBase = rtlDestination.getByRole("button", { name: /Base Sepolia/ });
  const [rtlEthereumBox, rtlBaseBox] = await Promise.all([
    rtlEthereum.boundingBox(),
    rtlBase.boundingBox(),
  ]);
  assert.ok(
    rtlEthereumBox && rtlBaseBox && rtlEthereumBox.x > rtlBaseBox.x,
    "RTL destination choices start at the right",
  );
  await rtlEthereum.focus();
  await page.keyboard.press("Tab");
  assert.match(
    await page.evaluate(() => document.activeElement?.textContent ?? ""),
    /Base Sepolia/,
    "Tab follows the visible RTL destination order",
  );
  await page.keyboard.press("Escape");
  await rtlDestination.waitFor({ state: "hidden" });

  const rtlCheckpointRecipient = "0x70997970c51812dc3a010c7d01b50e0d17dc79c8";
  const rtlCheckpointHash = "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef";
  await page.evaluate(
    ({ routerValue, recipientValue, hashValue }) => {
      localStorage.setItem(
        "hyperion.testnet.pending-transfer",
        JSON.stringify({
          router: routerValue,
          account: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
          recipient: recipientValue,
          destination: "sepolia",
          route: 1,
          bridgeAmount: "10000000",
          stage: "bridge",
          txHash: hashValue,
        }),
      );
      window.dispatchEvent(new Event("hyperion:pending-transfer"));
    },
    {
      routerValue: router,
      recipientValue: rtlCheckpointRecipient,
      hashValue: rtlCheckpointHash,
    },
  );
  await page.getByRole("button", { name: "Check saved record" }).click();
  const rtlRecovery = page.getByRole("dialog", { name: "Check your transfer" });
  await rtlRecovery.waitFor();
  assert.equal(await rtlRecovery.evaluate((node) => getComputedStyle(node).direction), "rtl");
  await rtlRecovery.getByText("Transaction details", { exact: true }).click();
  const rtlHash = rtlRecovery.locator("code").first();
  assert.equal(await rtlHash.textContent(), rtlCheckpointHash);
  assert.equal(await rtlHash.evaluate((node) => getComputedStyle(node).direction), "ltr");
  assert.ok(
    (await rtlRecovery.innerText()).includes(rtlCheckpointHash),
    "RTL recovery keeps the transaction hash in exact character order",
  );
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    false,
    "RTL recovery has no horizontal overflow",
  );
  await capture(page, "rtl-review-recovery");
  await page.evaluate(() => {
    localStorage.removeItem("hyperion.testnet.pending-transfer");
    window.dispatchEvent(new Event("hyperion:pending-transfer"));
  });

  await page.goto(`${origin}/transfers`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dir = "rtl";
  });
  await page.getByRole("heading", { name: "Transfer history" }).waitFor();
  await page.waitForTimeout(400);
  assert.equal(await page.getByLabel("Search indexed transfers").getAttribute("dir"), "ltr");
  assert.ok(
    await page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Main navigation"]');
      if (!nav) return false;
      const transform = getComputedStyle(nav, "::before").transform;
      return transform.startsWith("matrix(") && new DOMMatrix(transform).e < 0;
    }),
    "RTL activity tab indicator moves to the activity position",
  );
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    false,
    "RTL activity has no horizontal overflow",
  );
  await capture(page, "rtl-activity");

  const fixtureHash = "a".repeat(64);
  await page.goto(`${origin}/transfers/${fixtureHash}`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dir = "rtl";
  });
  await page.getByRole("heading", { name: "Transaction status" }).waitFor();
  assert.equal(await page.locator("p.mono").first().getAttribute("dir"), "ltr");
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    false,
    "RTL transfer detail has no horizontal overflow",
  );
  assert.deepEqual(errors, [], "Uncaught browser errors");
  console.log(
    `RTL browser smoke passed (${engine} ${browser.version()}): bridge form, destination reading order, review recovery, activity and transfer detail.`,
  );
} finally {
  await browser.close();
}
