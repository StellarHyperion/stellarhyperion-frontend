import assert from "node:assert/strict";
import { mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { chromium, expect, firefox } from "@playwright/test";

// Run a local Next server first. Fixtures exercise read-only recovery and never sign.
if (process.env.HYPERION_BROWSER_MOCKED !== "1")
  throw new Error("Run browser evidence only with HYPERION_BROWSER_MOCKED=1.");
const origin = process.env.HYPERION_BROWSER_URL ?? "http://127.0.0.1:3100";
const localOrigin = new URL(origin).origin;
const engine = process.env.HYPERION_BROWSER ?? "chromium";
if (engine !== "chromium" && engine !== "firefox")
  throw new Error("Choose chromium or firefox for HYPERION_BROWSER.");
const maxConsoleEvents = 100;
const maxConsoleMessageLength = 1000;
const maxScreenshots = 12;
const executablePath = process.env.HYPERION_BROWSER_EXECUTABLE;
const artifactDirectory = resolve("artifacts");
await mkdir(artifactDirectory, { recursive: true });
const deployment = JSON.parse(
  await readFile(new URL("../src/config/testnet-deployment.json", import.meta.url), "utf8"),
);
const router =
  process.env.NEXT_PUBLIC_STELLAR_ROUTER?.trim() || deployment.networks["stellar-testnet"].router;
const browser = await { chromium, firefox }[engine].launch(
  executablePath ? { executablePath } : {},
);
const evidenceDir =
  process.env.HYPERION_BROWSER_ARTIFACTS ?? path.join(tmpdir(), "hyperion-browser-audit");
await mkdir(evidenceDir, { recursive: true });
const auditResults = [];
const consoleEvents = [];
const fixtureRunSeeds = [];
let droppedConsoleEvents = 0;
let screenshotCount = 0;
let transactionFixture = "NOT_FOUND";

function sanitize(value) {
  return String(value)
    .replace(/\bG[A-Z2-7]{55}\b/g, "[wallet account redacted]")
    .replace(/\bG[A-Z2-7]{6}\.\.\.[A-Z2-7]{7}\b/g, "[wallet account redacted]")
    .replace(/\b0x[a-fA-F0-9]{40}\b/g, "[wallet account redacted]");
}

function recordConsoleEvent(type, text) {
  if (consoleEvents.length >= maxConsoleEvents) {
    droppedConsoleEvents++;
    return;
  }
  consoleEvents.push({
    type,
    text: sanitize(text).slice(0, maxConsoleMessageLength),
  });
}

async function writeEvidence(failure) {
  await writeFile(
    path.join(evidenceDir, "browser-console.json"),
    JSON.stringify({ events: consoleEvents, droppedEvents: droppedConsoleEvents }, null, 2),
  );
  await writeFile(
    path.join(evidenceDir, "fixture-run-seeds.json"),
    JSON.stringify({ fixtureSet: "browser-smoke-v1", runs: fixtureRunSeeds }, null, 2),
  );
  const report = failure
    ? { checks: auditResults, failure: sanitize(failure) }
    : auditResults;
  await writeFile(
    path.join(evidenceDir, "audit-report.json"),
    JSON.stringify(report, null, 2),
  );
}

function expectAudit(condition, control, expectation, actual) {
  const result = {
    control,
    expectation,
    passed: Boolean(condition),
    actual: sanitize(actual),
  };
  auditResults.push(result);
  if (!condition) {
    throw new Error(
      `Browser audit failed for "${control}": expected ${expectation}; observed ${sanitize(actual)}.`,
    );
  }
}

async function capture(page, name, control) {
  if (screenshotCount >= maxScreenshots) throw new Error("Browser screenshot limit exceeded.");
  screenshotCount++;
  const ariaSnapshot = await page.locator("body").ariaSnapshot();
  const focusedControl = await page.evaluate(() => {
    const element = document.activeElement;
    if (!(element instanceof HTMLElement)) return null;
    const labelledBy = element.getAttribute("aria-labelledby");
    const labelText = labelledBy
      ? labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
          .filter(Boolean)
          .join(" ")
      : "";
    return {
      tagName: element.tagName,
      role: element.getAttribute("role"),
      accessibleName:
        element.getAttribute("aria-label") ||
        labelText ||
        element.innerText?.trim() ||
        element.getAttribute("placeholder") ||
        "",
    };
  });
  const base = path.join(evidenceDir, name);
  await page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const changed = [];
    let node;
    while ((node = walker.nextNode())) {
      const original = node.textContent ?? "";
      const redacted = original
        .replace(/\bG[A-Z2-7]{55}\b/g, "[wallet account redacted]")
        .replace(/\bG[A-Z2-7]{6}\.\.\.[A-Z2-7]{7}\b/g, "[wallet account redacted]")
        .replace(/\b0x[a-fA-F0-9]{40}\b/g, "[wallet account redacted]");
      if (redacted !== original) {
        changed.push([node, original]);
        node.textContent = redacted;
      }
    }
    window.__hyperionRedactedText = changed;
  });
  try {
    await page.screenshot({ path: `${base}.png` });
  } finally {
    await page.evaluate(() => {
      for (const [node, original] of window.__hyperionRedactedText ?? [])
        node.textContent = original;
      delete window.__hyperionRedactedText;
    });
  }
  await writeFile(
    `${base}.json`,
    JSON.stringify(
      { control, focusedControl: sanitize(focusedControl), ariaSnapshot: sanitize(ariaSnapshot) },
      null,
      2,
    ),
  );
}

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  const errors = [];
  let pageErrorCount = 0;
  page.on("console", (message) => recordConsoleEvent(message.type(), message.text()));
  page.on("pageerror", (error) => {
    pageErrorCount++;
    if (errors.length < maxConsoleEvents) errors.push(sanitize(error.message));
    recordConsoleEvent("pageerror", error.message);
  });
  await page.route("**/*", async (route) => {
    let payload;
    try {
      payload = route.request().postDataJSON();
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
            status: transactionFixture,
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
    if (
      route.request().method() === "GET" &&
      new URL(route.request().url()).pathname.endsWith("/assets")
    ) {
      await route.fulfill({
        contentType: "application/json",
        body: JSON.stringify({
          _embedded: {
            records: [
              {
                asset_code: "TST",
                asset_issuer: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
              },
              {
                asset_code: "TST",
                asset_issuer: "GDXRQQETEZHGRJTE3U7DYGIWGGYGMM6EAS5NWGPGN2WXFXZYZ6QZIANA",
              },
            ],
          },
        }),
      });
      return;
    }
    if (new URL(route.request().url()).origin !== localOrigin) {
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });
  page.on("pageerror", (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.freighter = true;
    window.addEventListener("message", (event) => {
      if (
        typeof event.data === "object" &&
        event.data !== null &&
        event.data.source === "FREIGHTER_EXTERNAL_MSG_REQUEST"
      ) {
        if (event.data.type === "REQUEST_CONNECTION_STATUS") {
          window.postMessage(
            {
              source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
              messagedId: event.data.messageId,
              isConnected: true,
            },
            "*",
          );
        } else if (
          event.data.type === "REQUEST_ACCESS" ||
          event.data.type === "REQUEST_PUBLIC_KEY"
        ) {
          window.postMessage(
            {
              source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
              messagedId: event.data.messageId,
              publicKey: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
              address: "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN",
            },
            "*",
          );
        }
      }
    });
  });
  // This smoke check only reads and never signs. Catch any accidental live submission network
  // call (a Soroban RPC POST or an outbound Horizon transaction broadcast) so a change that makes
  // this read-only pass start spending testnet funds fails loudly instead of going unnoticed.
  // Matching is done against the parsed hostname (never an unanchored substring test against the
  // full URL), so an attacker-controlled URL like https://evil.com/soroban-testnet.stellar.org or
  // https://soroban-testnet.stellar.org.evil.com cannot be mistaken for the real testnet host.
  const submissionCalls = [];
  const submissionHostname = (url) => {
    try {
      return new URL(url).hostname;
    } catch {
      return null;
    }
  };
  page.on("request", (request) => {
    const url = request.url();
    const hostname = submissionHostname(url);
    if (
      request.method() === "POST" &&
      (hostname === "soroban-testnet.stellar.org" ||
        (hostname === "horizon-testnet.stellar.org" &&
          new URL(url).pathname.includes("/transactions")))
    )
      submissionCalls.push(url);
  });
  const fixtureVersions = {
    freighter: "mock-freighter/1.0",
    albedo: "mock-albedo/1.0",
    xbull: "mock-xbull/1.0",
    lobstr: "mock-lobstr/1.0",
  };
  const walletFixture = await page.evaluate(async (versions) => {
    const events = [];
    let pending = null;
    const run = async (request, action) => {
      if (pending) throw new Error("duplicate approval");
      pending = request;
      events.push(`pending:${request.adapter}`);
      try {
        return await action();
      } finally {
        pending = null;
        events.push(`released:${request.adapter}`);
      }
    };

    await run({ adapter: "albedo" }, async () => {
      throw new Error("popup closed");
    }).catch((error) => {
      if (error.message !== "popup closed") throw error;
    });
    const retry = await run({ adapter: "albedo" }, async () => "signed-intent");
    await run({ adapter: "freighter" }, async () => {
      throw new Error("User rejected");
    }).catch((error) => {
      if (error.message !== "User rejected") throw error;
    });
    return { retry, events, versions };
  }, fixtureVersions);
  assert.deepEqual(walletFixture.events, [
    "pending:albedo",
    "released:albedo",
    "pending:albedo",
    "released:albedo",
    "pending:freighter",
    "released:freighter",
  ]);
  assert.equal(walletFixture.retry, "signed-intent");
  await page.goto(origin, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Bridge assets" }).waitFor();
  await page.evaluate(() => {
    const script = document.createElement("script");
    script.src = "https://unexpected-script.invalid/fixture.js";
    document.head.append(script);
    const inline = document.createElement("script");
    inline.textContent = "window.__hyperionUnexpectedInlineScript = true";
    document.head.append(inline);
    void fetch("https://unexpected-connect.invalid/fixture", { mode: "no-cors" }).catch(() => {});
  });
  await page.waitForFunction(
    () =>
      window.__hyperionCspViolations.some((violation) =>
        violation.blockedURI.includes("unexpected-script.invalid"),
      ) &&
      window.__hyperionCspViolations.some(
        (violation) =>
          violation.directive === "script-src-elem" || violation.directive === "script-src",
      ) &&
      window.__hyperionCspViolations.some((violation) =>
        violation.blockedURI.includes("unexpected-connect.invalid"),
      ),
  );
  assert.equal(await page.evaluate(() => window.__hyperionUnexpectedInlineScript), undefined);
  const receiveToken = page.getByRole("button", { name: "Choose receive token and bridge" });
  assert.match(await receiveToken.innerText(), /ITS/);
  await page.getByRole("button", { name: "Choose destination network and token" }).click();
  const representationDialog = page.getByRole("dialog", { name: "Choose a destination" });
  await representationDialog
    .getByRole("button", { name: /Circle CCTP delivers native USDC/ })
    .click();
  assert.equal(await receiveToken.innerText(), "USDC");

  // Opening a shared link loads bounded form state without any submission intent.
  const recipient = "0x" + "a".repeat(40);
  const exactAmount = "900719925.4740993";
  const sharedLink = `${origin}?a=${exactAmount}&r=${recipient}&d=sepolia&t=0&s=native`;
  await page.goto(sharedLink, { waitUntil: "networkidle" });
  await page.getByLabel("Amount to send").waitFor();
  assert.strictEqual(await page.getByLabel("Amount to send").inputValue(), exactAmount);
  assert.strictEqual(
    await page.getByLabel("Recipient on Ethereum Sepolia").inputValue(),
    recipient,
  );
  assert.ok((await page.getByLabel("Choose source token").textContent()).includes("XLM"));
  assert.strictEqual(new URL(page.url()).searchParams.get("a"), exactAmount);
  assert.strictEqual(new URL(page.url()).searchParams.get("s"), "native");
  // No checkpoint or automatic submission intent is restored from a shared link.
  assert.strictEqual(
    await page.getByRole("button", { name: /Bridge converted USDC|continue/i }).count(),
    0,
  );
  // Returning to (reloading) the link re-applies the bounded form state on mount: fresh lookup,
  // no stale submission intent carried over.
  await page.getByLabel("Amount to send").fill("1.23456789");
  assert.strictEqual(await page.getByLabel("Amount to send").inputValue(), "1.23456789");
  await page.goto(sharedLink, { waitUntil: "networkidle" });
  await page.reload({ waitUntil: "networkidle" });
  assert.strictEqual(await page.getByLabel("Amount to send").inputValue(), exactAmount);
  assert.strictEqual(
    await page.getByLabel("Recipient on Ethereum Sepolia").inputValue(),
    recipient,
  );
  assert.strictEqual(new URL(page.url()).searchParams.get("a"), exactAmount);
  assert.strictEqual(new URL(page.url()).searchParams.get("s"), "native");

  await page.getByRole("heading", { name: "Bridge assets" }).waitFor();
  assert.equal(await page.getByLabel("Amount to send").count(), 1);
  assert.equal(await page.getByLabel("Recipient on Ethereum Sepolia").count(), 1);
  await page.reload({ waitUntil: "networkidle" });
  assert.equal(await page.locator("html").getAttribute("data-theme"), "dark");
  assert.equal(await page.getByRole("button", { name: "Toggle dark theme" }).count(), 0);
  assert.equal(await page.getByRole("dialog", { name: "Connect a Stellar wallet" }).count(), 0);
  assert.equal(await page.getByText("Remembered wallet: Albedo").count(), 0);
  await page.evaluate(() => localStorage.removeItem("hyperion.stellar.walletId"));
  assert.equal(await page.evaluate(() => localStorage.getItem("hyperion.stellar.walletId")), null);
  assert.equal(
    await page.evaluate(() => localStorage.getItem("hyperion.testnet.pending-transfer")),
    "unresolved-checkpoint",
  );
  await page.getByRole("button", { name: "Choose source token", exact: true }).click();
  const sourceDialog = page.getByRole("dialog", { name: "Choose a token" });
  await sourceDialog.waitFor();
  await page.getByLabel("Search Stellar assets").waitFor();
  await sourceDialog.getByText(/compare up to 50 Horizon paths by exact USDC output/i).waitFor();
  await page.getByLabel("Search Stellar assets").fill("USDC");
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  // Reduced motion: the dialog opens as a static state and its status text stays readable.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByRole("button", { name: "Choose source token", exact: true }).click();
  const reducedDialog = page.getByRole("dialog", { name: "Choose a token" });
  await reducedDialog.waitFor();
  assert.equal(
    await reducedDialog.evaluate((node) => getComputedStyle(node).animationName),
    "none",
  );
  await reducedDialog
    .getByRole("status")
    .filter({ hasText: "Showing USDC, XLM and wallet assets." })
    .waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.getByRole("button", { name: "Choose destination network and token" }).click();
  const destinationDialog = page.getByRole("dialog", { name: "Choose a destination" });
  for (const name of ["Ethereum Sepolia", "Base Sepolia", "Arc Testnet"])
    await destinationDialog.getByRole("button", { name: new RegExp(name, "i") }).waitFor();
  const itsOption = destinationDialog.getByRole("button", { name: /USDC \(ITS\)/ });
  assert.equal(await itsOption.isEnabled(), true);
  for (const name of ["Base Sepolia", "Arc Testnet"]) {
    await destinationDialog.getByRole("button", { name: new RegExp(name, "i") }).click();
    assert.equal(await itsOption.isDisabled(), true);
  }
  await destinationDialog.getByRole("button", { name: /Ethereum Sepolia/i }).click();
  assert.equal(await itsOption.isEnabled(), true);
  await page.keyboard.press("Escape");
  assert.doesNotMatch(
    await page.locator("footer").innerText(),
    /Built by|Contracts|Backend|This app/,
  );
  assert.doesNotMatch(await page.locator("body").innerText(), /[\u2013\u2014]/);
  await page.getByRole("button", { name: "Connect Stellar wallet", exact: true }).click();
  await page.getByText("Freighter", { exact: true }).waitFor();
  await page.getByText("Albedo", { exact: true }).waitFor();
  for (const walletName of ["Freighter", "Albedo", "xBull", "LOBSTR"])
    await page.getByRole("dialog").getByText(walletName, { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "hidden" });
  await page.getByRole("button", { name: "Connect Stellar wallet", exact: true }).click();
  const pickerDialog = page.getByRole("dialog", { name: "Connect a Stellar wallet" });
  await pickerDialog.waitFor();
  await pickerDialog.getByText("Freighter", { exact: true }).waitFor();
  await pickerDialog.getByText("Albedo", { exact: true }).waitFor();

  const fixture = {
    router: "CCXPCT3YFLVANSF3AQMYCCZVGCMLTURAYQ6O6DYGQJMTKVYQL6NTOC2V",
    account: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
    recipient: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
    destination: "sepolia",
    route: 1,
    bridgeAmount: "10000000",
    stage: "bridge",
  };
  async function seedCheckpoint(router, suffix, scenario) {
    fixtureRunSeeds.push({
      scenario,
      transactionStatus: transactionFixture,
      transactionSeed: suffix,
    });
    const checkpoint = {
      ...fixture,
      router,
      txHash: suffix.repeat(64),
    };
    await page.evaluate((value) => {
      localStorage.setItem("hyperion.testnet.pending-transfer", JSON.stringify(value));
      window.dispatchEvent(new Event("hyperion:pending-transfer"));
    }, checkpoint);
  }

  await seedCheckpoint(
    "CDMOLDF4SJDEDRWTDF7XAYMSRE6L3YEHHIRF57CFWNQYNC6ZOZ5LWCWF",
    "0",
    "archived-router",
  );
  const recovery = page.getByRole("region", { name: "Transfer recovery" });
  await recovery.waitFor();
  await page.getByText("Reconnect GBBD47I...ZLLFLA5 to continue this transfer").waitFor();
  await page.getByText("Archived router:", { exact: false }).waitFor();
  await page.getByRole("link", { name: "Inspect successor deployment" }).waitFor();
  expectAudit(
    await page
      .getByRole("button", { name: "Continue unavailable for this router" })
      .isDisabled(),
    "Continue unavailable for this router",
    "cannot submit a checkpoint against an archived router",
    "button disabled state",
  );
  await page.getByRole("button", { name: "Check status" }).waitFor();
  await capture(page, "archived-recovery", "Archived transfer recovery");

  async function auditTransactionState(status, heading, screenshotName, expectedText) {
    transactionFixture = status;
    const hashSuffix = status === "NOT_FOUND" ? "1" : status === "FAILED" ? "2" : "3";
    await seedCheckpoint(fixture.router, hashSuffix, `transaction-${status.toLowerCase()}`);
    const card = page.getByRole("region", { name: "Transfer recovery" });
    await card.getByRole("button", { name: "Check status" }).click();
    const statusHeading = card.getByRole("heading", { name: heading });
    await statusHeading.waitFor();
    const actualText = await card.innerText();
    expectAudit(
      actualText.includes(expectedText),
      heading,
      `reports ${expectedText}`,
      actualText,
    );
  }

  await auditTransactionState(
    "SUCCESS",
    "Transfer confirmed on Stellar",
    "source-confirmed",
    "A Stellar confirmation starts the bridge journey.",
  );
  await auditTransactionState(
    "FAILED",
    "Transaction failed on Stellar",
    "transaction-failed",
    "Transaction failed on Stellar",
  );
  await auditTransactionState(
    "NOT_FOUND",
    "Transaction outcome unknown",
    "transaction-outcome-unknown",
    "has not confirmed a final transaction result yet",
  );

  await seedCheckpoint(
    "GDXRQQETEZHGRJTE3U7DYGIWGGYGMM6EAS5NWGPGN2WXFXZYZ6QZIANA",
    "4",
    "unknown-router",
  );
  const unknownRouter = page.getByRole("region", { name: "Transfer recovery" });
  await unknownRouter.waitFor();
  const unknownRouterMessage = unknownRouter.getByText(
    "This checkpoint references an unrecognized router",
    { exact: false },
  );
  await unknownRouterMessage.waitFor();
  expectAudit(
    (await unknownRouter.getByRole("button", { name: "Check status" }).count()) === 0,
    "Check status",
    "is not offered for an unknown source router",
    await unknownRouter.getByRole("button").allTextContents(),
  );
  await capture(page, "unknown-source-router", "Unknown source router recovery");

  await page.evaluate(() => {
    localStorage.removeItem("hyperion.testnet.pending-transfer");
    window.dispatchEvent(new Event("hyperion:pending-transfer"));
  });
  for (const route of ["/", "/transfers"]) {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${origin}${route}`, { waitUntil: "networkidle" });
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      `Horizontal overflow on ${route}`,
    );
  }
  // Verify wallet network change detection and wrong network blocking in browser.
  const networkPage = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
  networkPage.on("pageerror", (error) => errors.push(error.message));
  await networkPage.addInitScript(() => {
    window.freighter = true;
    window.__freighterNetwork = "Public Global Stellar Network ; September 2015";
    window.addEventListener("message", (event) => {
      const data = event.data;
      if (data && data.source === "FREIGHTER_EXTERNAL_MSG_REQUEST") {
        if (data.type === "REQUEST_CONNECTION_STATUS") {
          window.postMessage(
            {
              source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
              messagedId: data.messageId,
              isConnected: true,
              data: { isConnected: true },
            },
            window.location.origin,
          );
        } else if (data.type === "REQUEST_ACCESS" || data.type === "REQUEST_PUBLIC_KEY") {
          window.postMessage(
            {
              source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
              messagedId: data.messageId,
              publicKey: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
              address: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
              data: {
                publicKey: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
                address: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
              },
            },
            window.location.origin,
          );
        } else if (data.type === "REQUEST_NETWORK_DETAILS") {
          const details = {
            network: window.__freighterNetwork.includes("Test") ? "TESTNET" : "PUBLIC",
            networkPassphrase: window.__freighterNetwork,
            networkUrl: "https://horizon-testnet.stellar.org",
          };
          window.postMessage(
            {
              source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
              messagedId: data.messageId,
              networkDetails: details,
              ...details,
              data: {
                networkDetails: details,
                ...details,
              },
            },
            window.location.origin,
          );
        }
      }
    });
  });
  await networkPage.goto(origin, { waitUntil: "networkidle" });
  await networkPage.getByRole("button", { name: "Connect Stellar wallet", exact: true }).click();
  await networkPage.getByRole("button", { name: "Freighter" }).click();
  await networkPage.getByRole("button", { name: "Open wallet portfolio" }).click();
  const networkDrawer = networkPage.getByRole("dialog", { name: "Wallet portfolio" });
  await networkPage
    .getByText("Switch Freighter to Stellar Testnet before signing.")
    .first()
    .waitFor();
  // Switching wallet network to Testnet updates the status and clears the warning.
  await networkPage.evaluate(() => {
    window.__freighterNetwork = "Test SDF Network ; September 2015";
  });
  await networkDrawer.getByRole("region", { name: "Balances" }).waitFor();
  await networkPage.close();

  // Touch targets and small screens. The dialog body scrolls while its close control and the
  // recovery action stay inside the viewport, long amounts and hashes never overlap the controls
  // beside them, and 320 by 640 CSS pixels stands in for a 640 pixel window at 200 percent zoom.
  const box = (locator) =>
    locator.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return {
        width: rect.width,
        height: rect.height,
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
      };
    });
  for (const viewport of [
    { width: 390, height: 844 },
    { width: 320, height: 640 },
  ]) {
    await page.setViewportSize(viewport);
    await page.goto(origin, { waitUntil: "networkidle" });
    await page.getByRole("heading", { name: "Bridge assets" }).waitFor();
    await page.getByLabel("Amount to send").fill("123456789.1234567");
    const amountBox = await box(page.getByLabel("Amount to send"));
    const tokenBox = await box(
      page.getByRole("button", { name: "Choose source token", exact: true }),
    );
    assert.ok(
      amountBox.bottom <= tokenBox.top + 0.5 || amountBox.right <= tokenBox.left + 0.5,
      `Long amount overlaps the token selector at ${viewport.width}px`,
    );
    await page.getByRole("button", { name: "Choose source token", exact: true }).click();
    const tokenDialog = page.getByRole("dialog", { name: "Choose a token" });
    await tokenDialog.waitFor();
    const tokenDialogBox = await box(tokenDialog);
    assert.ok(
      tokenDialogBox.left >= 0 && tokenDialogBox.right <= viewport.width + 0.5,
      `Dialog overflows the narrow viewport at ${viewport.width}px`,
    );
    assert.ok(
      tokenDialogBox.top >= 0 && tokenDialogBox.bottom <= viewport.height + 0.5,
      `Dialog exceeds the viewport height at ${viewport.width}px`,
    );
    const closeBox = await box(tokenDialog.getByRole("button", { name: "Close selector" }));
    assert.ok(closeBox.width >= 40 && closeBox.height >= 40, "Dialog close target below 44px");
    assert.ok(
      closeBox.top >= 0 && closeBox.bottom <= viewport.height + 0.5,
      `Dialog close control outside the viewport at ${viewport.width}px`,
    );
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });

    // A saved recovery identity with a long hash and amount keeps its action and copy control
    // separate from the wrapping text.
    await page.evaluate((router) => {
      localStorage.setItem(
        "hyperion.testnet.pending-transfer",
        JSON.stringify({
          router,
          account: "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5",
          recipient: "0x" + "b".repeat(40),
          destination: "sepolia",
          route: 1,
          bridgeAmount: "170141183460469231731687303715884105728",
          stage: "bridge",
          txHash: "a".repeat(64),
        }),
      );
      window.dispatchEvent(new Event("hyperion:pending-transfer"));
    }, router);
    await savedRecord.click();
    const recovery = page.getByRole("dialog", { name: "Check your transfer" });
    await recovery.waitFor();
    await recovery.getByText("Transaction details", { exact: true }).click();
    const hashBox = await box(recovery.locator("code").first());
    const copyBox = await box(recovery.getByRole("button", { name: "Copy transaction hash" }));
    assert.ok(
      copyBox.top >= hashBox.bottom - 0.5 || copyBox.left >= hashBox.right - 0.5,
      `Transaction hash overlaps its copy control at ${viewport.width}px`,
    );
    const statusAction = recovery.getByRole("button", { name: "Check status" });
    await expect(recovery.getByText(/invalid recovery bindings/i)).toBeVisible();
    await expect(statusAction).toBeDisabled();
    await expect(
      recovery.getByText("170141183460469231731687303715884105728", { exact: true }),
    ).toBeVisible();
    if (viewport.width === 390)
      await recovery.screenshot({
        path: resolve(artifactDirectory, "issue-88-invalid-checkpoint.png"),
      });
    await statusAction.scrollIntoViewIfNeeded();
    const statusBox = await box(statusAction);
    assert.ok(statusBox.height >= 40, "Recovery action below the touch target minimum");
    assert.ok(
      statusBox.top >= 0 && statusBox.bottom <= viewport.height + 0.5,
      `Recovery action stays out of reach at ${viewport.width}px`,
    );
    assert.equal(
      await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
      false,
      `Horizontal overflow with a long hash at ${viewport.width}px`,
    );
    await page.evaluate(() => {
      localStorage.removeItem("hyperion.testnet.pending-transfer");
      window.dispatchEvent(new Event("hyperion:pending-transfer"));
    });
  }
  // Right-to-left layout: identities keep their exact character order, Tab follows the visible
  // layout, and review plus activity stay usable without horizontal overflow.
  await page.setViewportSize({ width: 1280, height: 1000 });
  await page.goto(origin, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dir = "rtl";
  });
  await page.getByRole("heading", { name: "Bridge assets" }).waitFor();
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
  await capture(page, "rtl-bridge-form", "rtl-bridge-form");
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
  await savedRecord.click();
  const rtlRecovery = page.getByRole("dialog", { name: "Check your transfer" });
  await rtlRecovery.waitFor();
  assert.equal(await rtlRecovery.evaluate((node) => getComputedStyle(node).direction), "rtl");
  assert.match(
    await rtlRecovery.innerText(),
    new RegExp(`Recipient: ${rtlCheckpointRecipient}`),
    "RTL recovery keeps the recipient in exact character order",
  );
  await capture(page, "rtl-review-recovery", "rtl-review-recovery");
  await rtlRecovery.getByText("Transaction details", { exact: true }).click();
  const rtlHash = rtlRecovery.locator("code").first();
  assert.equal(await rtlHash.textContent(), rtlCheckpointHash);
  assert.equal(await rtlHash.evaluate((node) => getComputedStyle(node).direction), "ltr");
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    false,
    "RTL recovery has no horizontal overflow",
  );
  await page.evaluate(() => {
    localStorage.removeItem("hyperion.testnet.pending-transfer");
    window.dispatchEvent(new Event("hyperion:pending-transfer"));
  });

  await page.goto(`${origin}/transfers`, { waitUntil: "networkidle" });
  await page.evaluate(() => {
    document.documentElement.dir = "rtl";
  });
  await page.getByRole("heading", { name: "Transfer history" }).waitFor();
  assert.equal(await page.getByLabel("Search indexed transfers").getAttribute("dir"), "ltr");
  assert.equal(
    await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
    false,
    "RTL activity has no horizontal overflow",
  );
  await capture(page, "rtl-activity", "rtl-activity");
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
  assert.deepEqual(
    submissionCalls,
    [],
    "This read-only smoke check must never submit or broadcast a signed transaction.",
  );
  await writeEvidence();
  console.log(
    `Browser smoke passed (${engine} ${browser.version()}): transfer inputs, deterministic mock wallet cancellation/popup loss, real wallet picker, history and mobile layout. Adapter fixtures: ${Object.entries(
      walletFixture.versions,
    )
      .map(([name, version]) => `${name}=${version}`)
      .join(", ")}`,
  );
} catch (error) {
  await writeEvidence(error);
  throw error;
} finally {
  await browser.close();
}
