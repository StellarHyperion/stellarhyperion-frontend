import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox } from "@playwright/test";

// Run a local Next server first. This smoke check delays client JavaScript before hydration,
// then releases scripts to confirm interactive navigation. It never signs or submits transactions.

export const EXPECTED_NAV_ROUTES = [
  { label: "Bridge", href: "/", heading: "Bridge assets" },
  { label: "Activity", href: "/transfers", heading: "Transfer history" },
  { label: "Recover", href: "/recover", heading: "Recover a Stellar claim" },
];

export function isDelayedScriptUrl(urlString) {
  try {
    const { pathname } = new URL(urlString);
    return (
      pathname.startsWith("/_next/static/") &&
      (pathname.endsWith(".js") || pathname.endsWith(".mjs"))
    );
  } catch {
    return false;
  }
}

export function isSubmissionRequest(method, urlString) {
  if (method !== "POST") return false;
  try {
    const parsed = new URL(urlString);
    return (
      parsed.hostname === "soroban-testnet.stellar.org" ||
      (parsed.hostname === "horizon-testnet.stellar.org" &&
        parsed.pathname.includes("/transactions"))
    );
  } catch {
    return false;
  }
}

export function createScriptGate() {
  let released = false;
  const pending = [];
  const urls = [];

  return {
    isReleased() {
      return released;
    },
    pendingCount() {
      return pending.length;
    },
    delayedUrls() {
      return [...urls];
    },
    async waitForRelease(url) {
      if (released) return;
      urls.push(url);
      await new Promise((resolveHold) => {
        pending.push(resolveHold);
      });
    },
    releaseAll() {
      released = true;
      while (pending.length > 0) {
        const next = pending.shift();
        if (next) next();
      }
    },
  };
}

async function verifyPreHydrationRoute(page, route) {
  const nav = page.getByRole("navigation", { name: "Main navigation" });
  await nav.waitFor({ state: "visible" });

  for (const expected of EXPECTED_NAV_ROUTES) {
    const link = nav.getByRole("link", { name: expected.label, exact: true });
    await link.waitFor({ state: "visible" });
    assert.equal(await link.getAttribute("href"), expected.href);
    const current = await link.getAttribute("aria-current");
    if (expected.href === route.href) {
      assert.equal(current, "page", `Expected aria-current="page" on ${expected.label}`);
    } else {
      assert.equal(current, null, `Unexpected aria-current on ${expected.label}`);
    }
  }

  await page.getByRole("heading", { name: route.heading, exact: true }).waitFor({
    state: "visible",
  });
  await page.getByRole("link", { name: "Skip to main content" }).waitFor({ state: "attached" });

  // Safe non-interactive states before hydration: no signing modal or wallet prompt opens.
  assert.equal(await page.getByRole("dialog").count(), 0);
  if (route.href === "/") {
    const reviewButton = page.getByRole("button", { name: "Review transfer" });
    await reviewButton.waitFor({ state: "visible" });
    assert.equal(await reviewButton.isDisabled(), true);
  } else if (route.href === "/recover") {
    const reviewClaims = page.getByRole("button", { name: "Review claims" });
    await reviewClaims.waitFor({ state: "visible" });
    assert.equal(await reviewClaims.isDisabled(), true);
  }
}

export async function runDelayedJsNavigationSmoke({
  origin = process.env.HYPERION_BROWSER_URL ?? "http://127.0.0.1:3100",
  engine = process.env.HYPERION_BROWSER ?? "chromium",
  executablePath = process.env.HYPERION_BROWSER_EXECUTABLE,
} = {}) {
  if (engine !== "chromium" && engine !== "firefox") {
    throw new Error("Choose chromium or firefox for HYPERION_BROWSER.");
  }

  const browser = await { chromium, firefox }[engine].launch(
    executablePath ? { executablePath } : {},
  );
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 1000 } });
    const errors = [];
    const submissionCalls = [];
    const gate = createScriptGate();

    page.on("pageerror", (error) => errors.push(error.message));
    page.on("request", (request) => {
      if (isSubmissionRequest(request.method(), request.url())) {
        submissionCalls.push(request.url());
      }
    });

    await page.route("**/*", async (route) => {
      const requestUrl = route.request().url();
      if (isDelayedScriptUrl(requestUrl) && !gate.isReleased()) {
        await gate.waitForRelease(requestUrl);
      }
      try {
        await route.continue();
      } catch {
        // Ignore routes aborted during page navigation while scripts were intentionally delayed.
      }
    });

    // Phase 1: Verify visible route labels and safe non-interactive states while JS is delayed.
    for (const expectedRoute of EXPECTED_NAV_ROUTES) {
      await page.goto(`${origin}${expectedRoute.href}`, { waitUntil: "domcontentloaded" });
      await verifyPreHydrationRoute(page, expectedRoute);
    }

    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await verifyPreHydrationRoute(page, EXPECTED_NAV_ROUTES[0]);
    assert.ok(
      gate.delayedUrls().length > 0,
      "Expected at least one Next.js client script bundle to be delayed before hydration.",
    );

    // Phase 2: Release delayed scripts and confirm interactive client-side behavior after hydration.
    gate.releaseAll();
    await page.waitForLoadState("networkidle");

    const nav = page.getByRole("navigation", { name: "Main navigation" });
    await nav.getByRole("link", { name: "Activity", exact: true }).click();
    await page.getByRole("heading", { name: "Transfer history", exact: true }).waitFor();
    assert.equal(
      await nav.getByRole("link", { name: "Activity", exact: true }).getAttribute("aria-current"),
      "page",
    );
    const searchInput = page.getByLabel("Search indexed transfers");
    await searchInput.fill("usdc");
    assert.equal(await searchInput.inputValue(), "usdc");

    await nav.getByRole("link", { name: "Recover", exact: true }).click();
    await page.getByRole("heading", { name: "Recover a Stellar claim", exact: true }).waitFor();
    assert.equal(
      await nav.getByRole("link", { name: "Recover", exact: true }).getAttribute("aria-current"),
      "page",
    );
    const claimInput = page.getByLabel("Claim number");
    const reviewClaims = page.getByRole("button", { name: "Review claims" });
    assert.equal(await reviewClaims.isDisabled(), true);
    await claimInput.fill("1");
    assert.equal(await reviewClaims.isDisabled(), false);

    await nav.getByRole("link", { name: "Bridge", exact: true }).click();
    await page.getByRole("heading", { name: "Bridge assets", exact: true }).waitFor();
    assert.equal(
      await nav.getByRole("link", { name: "Bridge", exact: true }).getAttribute("aria-current"),
      "page",
    );

    await page.getByRole("button", { name: "Choose source token", exact: true }).click();
    await page.getByRole("dialog", { name: "Choose a token" }).waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });

    await page.getByRole("button", { name: "Connect Stellar wallet", exact: true }).click();
    await page
      .getByRole("dialog", { name: "Connect a Stellar wallet" })
      .waitFor({ state: "visible" });
    await page.keyboard.press("Escape");
    await page.getByRole("dialog").waitFor({ state: "hidden" });

    const amountInput = page.getByLabel("Amount to send");
    await amountInput.fill("2.5");
    assert.equal(await amountInput.inputValue(), "2.5");

    assert.deepEqual(errors, [], "Uncaught browser errors");
    assert.deepEqual(
      submissionCalls,
      [],
      "Delayed-JS navigation smoke check must never submit or broadcast a signed transaction.",
    );

    console.log(
      `Delayed-JS navigation smoke passed (${engine} ${browser.version()}): delayed ${gate.delayedUrls().length} script request(s), verified pre-hydration route labels and safe states, and confirmed post-hydration navigation without signing.`,
    );
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await runDelayedJsNavigationSmoke();
}
