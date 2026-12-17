import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { chromium, expect } from "@playwright/test";
import {
  Account,
  Address,
  Contract,
  Keypair,
  TransactionBuilder,
  nativeToScVal,
  xdr,
} from "@stellar/stellar-sdk";

const base = process.env.HYPERION_BROWSER_URL ?? "http://localhost:3000/";
const deployment = JSON.parse(
  await readFile(new URL("../src/config/testnet-deployment.json", import.meta.url), "utf8"),
);
const stellar = deployment.networks["stellar-testnet"];
const recipient = `0x${"a".repeat(40)}`;
const account = Keypair.random();
const requestedAmount = 10_000_000n;
const browser = await chromium.launch({ executablePath: process.env.HYPERION_BROWSER_EXECUTABLE });
const checkpointKey = "hyperion.testnet.pending-transfer";
const stellarFixtureOrigins = new Set([
  "https://soroban-testnet.stellar.org",
  "https://horizon-testnet.stellar.org",
]);

for (const width of [1280, 390]) {
  const context = await browser.newContext({ viewport: { width, height: 844 } });
  try {
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (cause) => errors.push(cause.message));
    const transaction = new TransactionBuilder(new Account(account.publicKey(), "0"), {
      fee: "100",
      networkPassphrase: stellar.networkPassphrase,
    })
      .addOperation(
        new Contract(stellar.router).call(
          "bridge_out_with_gas",
          new Address(account.publicKey()).toScVal(),
          nativeToScVal({
            token: new Address(stellar.tokens.USDC.sacId),
            amount: nativeToScVal(requestedAmount, { type: "i128" }),
            route: nativeToScVal(1, { type: "u32" }),
            destination_decimals: nativeToScVal(7, { type: "u32" }),
            min_destination_amount: nativeToScVal(9_970_000n, { type: "i128" }),
            destination: {
              chain: "sepolia",
              address: Buffer.from(recipient.slice(2).padStart(64, "0"), "hex"),
            },
          }),
          nativeToScVal(1_000_000n, { type: "i128" }),
        ),
      )
      .setTimeout(60)
      .build();
    transaction.sign(account);
    const txHash = Buffer.from(transaction.hash()).toString("hex");
    const checkpoint = {
      router: stellar.router,
      account: account.publicKey(),
      recipient,
      destination: "sepolia",
      route: 1,
      bridgeAmount: requestedAmount.toString(),
      stage: "bridge",
      txHash,
    };
    let outcome = "unknown";
    let deliveryResponse = "missing";
    await page.route(
      (url) => stellarFixtureOrigins.has(url.origin),
      async (route) => {
        if (route.request().method() === "POST") {
          const request = route.request().postDataJSON();
          if (request.method === "getNetwork")
            return route.fulfill({
              json: {
                jsonrpc: "2.0",
                id: request.id,
                result: { passphrase: stellar.networkPassphrase, protocolVersion: 23 },
              },
            });
          if (request.method === "getTransaction")
            return route.fulfill({
              json: {
                jsonrpc: "2.0",
                id: request.id,
                result: { status: "NOT_FOUND", latestLedger: 2, oldestLedger: 1 },
              },
            });
          assert.notEqual(request.method, "sendTransaction", "Recovery may not broadcast");
        } else if (route.request().url() === "https://horizon-testnet.stellar.org/") {
          return route.fulfill({ json: { network_passphrase: stellar.networkPassphrase } });
        } else if (route.request().url().endsWith(`/transactions/${txHash}`)) {
          if (outcome === "unknown") return route.fulfill({ status: 404, json: {} });
          const successful = outcome === "confirmed";
          const result = new xdr.TransactionResult({
            feeCharged: 100n,
            result: successful
              ? xdr.TransactionResultResult.txSuccess([
                  xdr.OperationResult.opInner(
                    xdr.OperationResultTr.invokeHostFunction(
                      xdr.InvokeHostFunctionResult.invokeHostFunctionSuccess(new Uint8Array(32)),
                    ),
                  ),
                ])
              : xdr.TransactionResultResult.txBadSeq(),
            ext: xdr.TransactionResultExt.v0(),
          });
          return route.fulfill({
            json: {
              hash: txHash,
              source_account: checkpoint.account,
              successful,
              envelope_xdr: transaction.toXdr(),
              result_xdr: result.toXdr("base64"),
            },
          });
        }
        return route.continue();
      },
    );
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await page.route(`**/v1/transfers/by-tx/${txHash}`, async (route) => {
      const response = deliveryResponse;
      if (response === "missing") return route.fulfill({ status: 404, json: {} });
      if (response === "unavailable") {
        await new Promise((resolve) => setTimeout(resolve, 350));
        return route.fulfill({ status: 503, json: {} });
      }
      const delivered = response !== "pending";
      return route.fulfill({
        json: {
          stage: delivered ? "delivered" : "delivering",
          route: 1,
          origin: {
            chain: "stellar-testnet",
            sender: checkpoint.account,
            txHash,
            token: stellar.tokens.USDC.sacId,
            router: stellar.router,
          },
          destination: {
            chain: "sepolia",
            recipient: response === "mismatch" ? `0x${"b".repeat(40)}` : recipient,
            delivered,
            txHash: `0x${"a".repeat(64)}`,
            amount: "9970000",
            decimals: 7,
          },
          ...(response === "invalidated" ? { proofRevision: { status: "invalidated" } } : {}),
        },
      });
    });
    await page.goto(base, { waitUntil: "domcontentloaded" });
    const amount = page.getByRole("textbox", { name: "Amount to send" });
    const modal = page.locator("dialog#pending-recovery");
    const resume = page.getByRole("button", { name: "Check saved record" });
    await expect(amount).toBeEnabled();
    await expect(modal).toHaveCount(0);
    await expect(resume).toHaveCount(0);
    const raw = JSON.stringify(checkpoint);
    await page.evaluate(
      ([key, value]) => {
        localStorage.setItem(key, value);
        window.dispatchEvent(new Event("hyperion:pending-transfer"));
      },
      [checkpointKey, raw],
    );
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(resume).toBeVisible();
    await expect(modal).toHaveCount(0);
    await resume.click();
    const check = modal.getByRole("button", { name: "Check status" });
    await expect(check).toBeFocused();
    await expect(modal.getByText(txHash, { exact: true })).toBeHidden();
    await expect(modal.getByRole("button", { name: /^close/i })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.mouse.click(1, 1);
    await expect(modal).toBeVisible();
    await check.click();
    await expect(modal.getByRole("status")).toContainText("hasn’t confirmed");
    // Browser Back and Forward gestures interrupt dismiss confirmation without dismissing the
    // saved record or opening an unexpected approval step.
    await page.evaluate(() => {
      window.history.pushState({ recoveryGesture: true }, "", "/?recovery-gesture=1");
    });
    for (const gesture of ["back", "forward", "back", "forward"]) {
      await modal.getByRole("button", { name: "Dismiss saved record" }).click();
      await expect(
        modal.getByRole("button", { name: "Dismiss record", exact: true }),
      ).toBeVisible();
      if (gesture === "back") await page.goBack({ waitUntil: "domcontentloaded" });
      else await page.goForward({ waitUntil: "domcontentloaded" });
      await expect(modal).toBeVisible();
      await expect(modal.getByRole("heading", { name: "Check your transfer" })).toBeVisible();
      await expect(modal.getByRole("button", { name: "Dismiss saved record" })).toBeVisible();
      await expect(modal.getByRole("button", { name: "Go back" })).toHaveCount(0);
      await expect(
        modal.getByRole("button", { name: /Approve|Bridge converted USDC/ }),
      ).toHaveCount(0);
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), checkpointKey), raw);
    }
    await modal.getByRole("button", { name: "Dismiss saved record" }).click();
    await modal.getByRole("button", { name: "Go back" }).click();
    await expect(check).toBeFocused();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(resume).toBeVisible();
    await expect(modal).toHaveCount(0);
    await expect(amount).toBeDisabled();
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), checkpointKey), raw);
    await page.getByRole("link", { name: "Recover", exact: true }).click();
    await page.getByRole("link", { name: "Check saved transfer" }).click();
    await expect(check).toBeFocused();
    await expect(page).not.toHaveURL(/#pending-recovery/);

    const otherTab = await context.newPage();
    await otherTab.goto(base, { waitUntil: "domcontentloaded" });
    const replaced = JSON.stringify({ ...checkpoint, txHash: "f".repeat(64) });
    await otherTab.evaluate(
      ([key, value]) => localStorage.setItem(key, value),
      [checkpointKey, replaced],
    );
    await expect(modal).toHaveCount(0);
    await expect(resume).toBeVisible();
    await resume.click();
    await modal.getByText("Transaction details", { exact: true }).click();
    await expect(modal.getByText("f".repeat(64), { exact: true })).toBeVisible();
    await modal.getByRole("button", { name: "Dismiss saved record" }).click();
    await otherTab.evaluate(async () => {
      await new Promise((ready) => {
        void navigator.locks.request("hyperion.testnet.transfer-signing", () => {
          return new Promise((release) => {
            window.__releaseSigning = release;
            ready();
          });
        });
      });
    });
    const dismiss = modal.getByRole("button", { name: "Dismiss record", exact: true });
    await dismiss.click();
    await expect(modal.getByRole("alert")).toHaveText(/still in progress/);
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), checkpointKey), replaced);
    await otherTab.evaluate(() => window.__releaseSigning());
    await dismiss.click();
    await expect(modal).toHaveCount(0);
    await expect(amount).toBeFocused();
    assert.equal(
      await page.evaluate(
        (key) => localStorage.getItem(key),
        `${checkpointKey}.dismissed.${"f".repeat(64)}.0`,
      ),
      replaced,
    );
    await otherTab.close();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(amount).toBeEnabled();
    await expect(resume).toHaveCount(0);
    await expect(modal).toHaveCount(0);
    await page.evaluate(
      ([key, value]) => {
        localStorage.setItem(key, value);
        window.dispatchEvent(new Event("hyperion:pending-transfer"));
      },
      [checkpointKey, raw],
    );
    await resume.click();
    outcome = width === 390 ? "failed" : "confirmed";
    await check.click();
    if (outcome === "confirmed") {
      await expect(modal.getByRole("heading", { name: "Waiting for delivery" })).toBeVisible();
      await expect(modal.getByRole("button", { name: "Done" })).toHaveCount(0);
      if (process.env.HYPERION_TEST_INDEXER === "1") {
        const checkDelivery = modal.getByRole("button", { name: "Check delivery" });
        const status = modal.getByRole("status");
        await expect(status).toContainText("isn’t in Hyperion’s history yet");
        await expect(modal.getByRole("link", { name: "View destination wallet" })).toHaveAttribute(
          "href",
          `https://sepolia.etherscan.io/address/${recipient}`,
        );
        deliveryResponse = "unavailable";
        await checkDelivery.click();
        await expect(modal.getByRole("button", { name: "Checking…" })).toBeDisabled();
        await expect(
          modal.getByRole("heading", { name: "Delivery status unavailable" }),
        ).toBeVisible();
        await expect(status).toContainText("Hyperion couldn’t check delivery");
        deliveryResponse = "pending";
        await checkDelivery.click();
        await expect(status).toContainText("hasn’t been verified yet");
        deliveryResponse = "mismatch";
        await checkDelivery.click();
        await expect(status).toContainText("couldn’t verify a matching destination payment");
        await expect(modal.getByRole("button", { name: "Done" })).toHaveCount(0);
        deliveryResponse = "invalidated";
        await checkDelivery.click();
        await expect(checkDelivery).toBeEnabled();
        await expect(modal.getByRole("heading", { name: "Delivery not verified" })).toBeVisible();
        deliveryResponse = "verified";
        await checkDelivery.click();
        await expect(modal.getByRole("heading", { name: "Transfer delivered" })).toBeVisible();
      }
    } else await expect(modal.getByRole("heading", { name: "Transfer failed" })).toBeVisible();
    if (outcome === "failed" || process.env.HYPERION_TEST_INDEXER === "1") {
      await modal.getByRole("button", { name: "Done" }).click();
      await expect(modal).toHaveCount(0);
      await expect(page.getByRole("textbox", { name: "Amount to send" })).toBeFocused();
      assert.equal(await page.evaluate((key) => localStorage.getItem(key), checkpointKey), null);
    }
    assert.deepEqual(errors, []);
    console.log(
      `${width}px: clean visit, explicit recovery, interrupted dismiss gestures, stale dismissal, cross-tab safety, and ${outcome} source verified.`,
    );
  } finally {
    await context.close();
  }
}
await browser.close();
