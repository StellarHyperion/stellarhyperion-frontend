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
    let delivered = false;
    let mismatchedEvidence = true;
    await page.route(
      (url) => url.hostname.includes("stellar.org") || url.hostname.includes("stellarchain.io"),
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
    await page.route(`**/v1/transfers/by-tx/${txHash}`, (route) =>
      route.fulfill({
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
            recipient: mismatchedEvidence ? `0x${"b".repeat(40)}` : recipient,
            delivered,
            txHash: `0x${"a".repeat(64)}`,
            amount: "9970000",
            decimals: 7,
          },
        },
      }),
    );
    await page.goto(base, { waitUntil: "domcontentloaded" });
    const raw = JSON.stringify(checkpoint);
    await page.evaluate(
      ([key, value]) => {
        localStorage.setItem(key, value);
        window.dispatchEvent(new Event("hyperion:pending-transfer"));
      },
      [checkpointKey, raw],
    );
    const modal = page.locator("dialog#pending-recovery");
    const check = modal.getByRole("button", { name: "Check status" });
    await expect(check).toBeFocused();
    await expect(modal.getByText(txHash, { exact: true })).toBeHidden();
    await expect(modal.getByRole("button", { name: /^close/i })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await page.mouse.click(1, 1);
    await expect(modal).toBeVisible();
    await check.click();
    await expect(modal.getByRole("status")).toContainText("hasn’t confirmed");
    await modal.getByRole("button", { name: "Cancel recovery" }).click();
    await modal.getByRole("button", { name: "Keep checking" }).click();
    await expect(check).toBeFocused();
    await modal.getByRole("button", { name: "Cancel recovery" }).click();
    await modal.getByRole("button", { name: "Stop recovery" }).click();
    const resume = page.getByRole("button", { name: "Resume saved transfer" });
    await expect(modal).toHaveCount(0);
    await expect(resume).toBeFocused();
    await expect(page.getByRole("textbox", { name: "Amount to send" })).toBeDisabled();
    assert.equal(await page.evaluate((key) => localStorage.getItem(key), checkpointKey), raw);
    await resume.click();
    await expect(check).toBeFocused();
    await page.reload({ waitUntil: "domcontentloaded" });
    await expect(check).toBeFocused();
    outcome = width === 390 ? "failed" : "confirmed";
    await check.click();
    if (outcome === "confirmed") {
      await expect(modal.getByRole("heading", { name: "Waiting for delivery" })).toBeVisible();
      await expect(modal.getByRole("button", { name: "Done" })).toHaveCount(0);
      if (process.env.HYPERION_TEST_INDEXER === "1") {
        const checkDelivery = modal.getByRole("button", { name: "Check delivery" });
        delivered = true;
        await checkDelivery.click();
        await expect(checkDelivery).toBeEnabled();
        await expect(modal.getByRole("heading", { name: "Waiting for delivery" })).toBeVisible();
        mismatchedEvidence = false;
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
      `${width}px: modal dismissal, explicit cancellation, saved state, and ${outcome} source verified.`,
    );
  } finally {
    await context.close();
  }
}
await browser.close();
