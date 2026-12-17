import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const origin = process.env.HYPERION_BROWSER_URL ?? "http://localhost:3000/";
const executablePath = process.env.HYPERION_BROWSER_EXECUTABLE;
const browser = await chromium.launch({ executablePath });
const account = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";

async function checkInvalidColor(locator) {
  await expect
    .poll(() =>
      locator.evaluate((element) => {
        const sample = document.createElement("span");
        sample.style.color = "var(--state-failed)";
        document.body.append(sample);
        const expectedColor = getComputedStyle(sample).color;
        sample.remove();
        return getComputedStyle(element).borderTopColor === expectedColor;
      }),
    )
    .toBe(true);
}

async function checkKeyboardViewport(page, field, error) {
  await field.focus();
  await page.setViewportSize({ width: 320, height: 360 });
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(error).not.toHaveText("");
  assert.equal(await field.getAttribute("aria-describedby"), await error.getAttribute("id"));
  await field.scrollIntoViewIfNeeded();
  const fieldState = await field.evaluate((element) => {
    const bounds = element.getBoundingClientRect();
    const scrollingElement = document.scrollingElement;
    return {
      active: document.activeElement === element,
      visible: bounds.top >= 0 && bounds.bottom <= window.innerHeight,
      scrollable:
        !!scrollingElement && scrollingElement.scrollHeight > scrollingElement.clientHeight,
      viewportHeight: window.innerHeight,
    };
  });
  assert.equal(fieldState.viewportHeight, 360);
  assert(
    fieldState.active,
    "the focused bridge field should stay active while the viewport resizes",
  );
  assert(
    fieldState.visible,
    "the focused bridge field should scroll fully into the keyboard viewport",
  );
  assert(
    fieldState.scrollable,
    "the bridge form should remain scrollable with the keyboard open",
  );
  await page.setViewportSize({ width: 390, height: 900 });
}

try {
  for (const width of [1280, 390]) {
    const page = await browser.newPage({
      viewport: { width, height: 900 },
      colorScheme: "light",
      hasTouch: width === 390,
      reducedMotion: width === 390 ? "reduce" : "no-preference",
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript((address) => {
      localStorage.setItem("hyperion.theme", "light");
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
    await page.route(`**/accounts/${account}`, (route) =>
      route.fulfill({
        json: {
          balances: [{ asset_type: "native", balance: "9997.3744876" }],
          subentry_count: 0,
          num_sponsoring: 0,
          num_sponsored: 0,
        },
      }),
    );
    await page.route("**/ledgers?order=desc&limit=1", (route) =>
      route.fulfill({
        json: {
          _embedded: { records: [{ base_reserve_in_stroops: 5000000, base_fee_in_stroops: 100 }] },
        },
      }),
    );
    const response = await page.goto(origin, { waitUntil: "domcontentloaded" });
    assert.match(await response.text(), /<html\b[^>]*\bdata-theme="dark"/);
    await page
      .locator("canvas[data-ready], svg[data-sky-fallback]")
      .first()
      .waitFor({ timeout: 90_000 });
    await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
    await expect(page.locator("html")).toHaveCSS("color-scheme", "dark");
    await expect(page.getByRole("button", { name: "Toggle dark theme" })).toHaveCount(0);
    await expect(page.getByRole("combobox", { name: "Stellar network" })).toHaveCount(0);
    await page.getByRole("button", { name: "Connect wallet", exact: true }).click();
    const wallet = page.getByRole("dialog", { name: "Connect a Stellar wallet" });
    await wallet.getByRole("button", { name: "Freighter", exact: true }).click();
    const avatar = page.getByRole("button", { name: "Open wallet portfolio" });
    await avatar.click();
    const portfolio = page.getByRole("dialog", { name: "Wallet portfolio" });
    const network = portfolio.getByRole("combobox", { name: "Stellar network" });
    await expect(network).toHaveValue("testnet");
    await expect(network.getByRole("option", { name: /Stellar Mainnet/ })).toBeDisabled();
    await portfolio.getByRole("button", { name: "Network", exact: true }).click();
    await expect(portfolio.getByRole("region", { name: "Network activity" })).toBeVisible();
    await expect(network).toHaveValue("testnet");
    await portfolio.getByRole("button", { name: "Close Wallet portfolio" }).click();
    await expect(network).toHaveCount(0);
    const balance = page.locator("#source-token-balance");
    await expect(balance).toHaveText("0 USDC");

    const picker = page.getByRole("button", { name: "Choose source token" });
    await picker.click();
    const tokens = page.getByRole("dialog", { name: "Choose a token" });
    await tokens.getByRole("button", { name: /\bXLM\b/ }).click();
    await expect(balance).toHaveText("9997.3744876 XLM");
    await expect(picker).toHaveAccessibleDescription("9997.3744876 XLM");
    const [tokenBox, balanceBox] = await Promise.all([picker.boundingBox(), balance.boundingBox()]);
    assert(tokenBox && balanceBox && balanceBox.y >= tokenBox.y + tokenBox.height);
    assert(
      balanceBox.x < tokenBox.x + tokenBox.width && balanceBox.x + balanceBox.width > tokenBox.x,
    );

    const bridge = page.getByRole("region", { name: "Bridge assets" });
    const amount = bridge.getByRole("textbox", { name: "Amount to send" });
    const recipient = bridge.getByRole("textbox", { name: "Recipient on Ethereum Sepolia" });
    const review = bridge.getByRole("button", { name: "Review transfer" });
    assert.doesNotMatch(
      await bridge.innerText(),
      /Enter an amount to send|Balance:|spendable after reserve|Inspect canonical USDC identity|Axelar ITS delivers a representation/,
    );
    await amount.fill("1.00000001");
    await expect(amount).toHaveAttribute("aria-invalid", "true");
    await expect(amount).toHaveValue("1.00000001");
    await expect(amount).toHaveAccessibleDescription(/up to 7 decimal places.*comma or period/i);
    if (width === 390)
      await checkKeyboardViewport(page, amount, page.locator("#send-amount-error"));
    await checkInvalidColor(bridge.locator('[data-invalid="true"]'));
    await expect(review).toBeDisabled();
    await amount.fill("١٢,٣٤٥٦٧٨");
    await expect(amount).toHaveValue("١٢,٣٤٥٦٧٨");
    await expect(amount).toHaveAttribute("aria-invalid", "false");
    await amount.fill("1.25");
    await expect(amount).toHaveAttribute("aria-invalid", "false");
    await expect(bridge.locator('[data-invalid="true"]')).toHaveCount(0);
    await expect(recipient).toHaveAccessibleDescription(/wallet address on Ethereum Sepolia/);
    const estimate = bridge.getByRole("status", { name: "Minimum received" });
    await expect(estimate).toHaveText("Getting a quote…", { timeout: 20_000 });
    const indicator = estimate.locator("svg");
    if (width === 390) {
      await expect(indicator).toHaveCSS("animation-name", "none");
    } else {
      await expect.poll(() => indicator.evaluate((node) => node.getAnimations().length)).toBe(1);
      const firstTransform = await indicator.evaluate((node) => getComputedStyle(node).transform);
      await expect
        .poll(() => indicator.evaluate((node) => getComputedStyle(node).transform))
        .not.toBe(firstTransform);
    }
    await expect(recipient).toHaveValue("");
    await expect(review).toBeDisabled();
    await recipient.fill("0x123");
    await expect(recipient).toHaveAttribute("aria-invalid", "true");
    if (width === 390)
      await checkKeyboardViewport(page, recipient, page.locator("#recipient-error"));
    await checkInvalidColor(recipient);
    await expect(review).toBeDisabled();
    const balanceShortcuts = bridge.getByRole("button", { name: "Balance shortcuts" });
    const shortcuts = bridge.getByRole("group", { name: "Use spendable balance" });
    await expect(shortcuts).toBeHidden();
    for (const label of ["25%", "50%", "75%", "Max"]) {
      if (width === 390) await balanceShortcuts.tap();
      else await balanceShortcuts.hover();
      await expect(shortcuts).toBeVisible();
      await shortcuts.getByRole("button", { name: label, exact: true }).click();
      await expect(amount).toBeFocused();
      await expect(shortcuts).toBeHidden();
      if (label === "25%") await expect(amount).toHaveValue("2498.5936169");
      if (label === "Max") await expect(amount).toHaveValue("9994.3744676");
    }
    assert.deepEqual(errors, []);
    console.log(
      `${width}px: wallet network, lean bridge fields, quote motion, and exact balance shortcuts verified.`,
    );
    await page.close();
  }
} finally {
  await browser.close();
}
