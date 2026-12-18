import assert from "node:assert/strict";
import { chromium, expect } from "@playwright/test";

const origin = process.env.HYPERION_BROWSER_URL ?? "http://localhost:3000/";
const cdp = process.env.HYPERION_BROWSER_CDP_URL;
const executablePath = process.env.HYPERION_BROWSER_EXECUTABLE;
const softwareGl = process.env.HYPERION_BROWSER_SOFTWARE_GL === "1";
const browser = cdp
  ? await chromium.connectOverCDP(cdp)
  : await chromium.launch({
      executablePath,
      args: softwareGl
        ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
        : [],
    });

async function brightPixels(page, point) {
  const screenshot = await page.screenshot({
    clip: { x: point.x - 62, y: point.y - 62, width: 124, height: 124 },
    scale: "css",
  });
  return page.evaluate(
    async (url) => {
      const image = new Image();
      image.src = url;
      await image.decode();
      const canvas = document.createElement("canvas");
      canvas.width = image.width;
      canvas.height = image.height;
      const context = canvas.getContext("2d");
      context.drawImage(image, 0, 0);
      const { data } = context.getImageData(0, 0, image.width, image.height);
      let total = 0;
      for (let offset = 0; offset < data.length; offset += 4) {
        if (data[offset] > 165 && data[offset + 1] > 155 && data[offset + 2] > 185) total++;
      }
      return total;
    },
    `data:image/png;base64,${screenshot.toString("base64")}`,
  );
}

try {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    for (const blockWebGl of [false, true]) {
      const page = await browser.newPage({ viewport: { width: 1280, height: 920 }, reducedMotion });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      if (blockWebGl) {
        await page.addInitScript(() => {
          const context = HTMLCanvasElement.prototype.getContext;
          HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
            return kind === "webgl" ? null : context.call(this, kind, ...args);
          };
        });
      }
      await page.goto(origin, { waitUntil: "domcontentloaded" });
      const ready = page.locator('canvas[data-ready="true"], svg[data-sky-fallback]').first();
      await ready.waitFor({ timeout: 90_000 });
      const fallback = (await ready.getAttribute("data-sky-fallback")) === "true";
      if (blockWebGl || softwareGl) assert.equal(fallback, blockWebGl);
      const renderer = fallback ? "SVG fallback" : "WebGL";
      const sky = await page.locator('section[aria-labelledby="bridge-title"]').boundingBox();
      assert(sky);
      const pointAt = (horizontal, vertical) => ({
        x: Math.round(sky.x + sky.width * horizontal),
        y: Math.round(sky.y + sky.height * vertical),
      });
      const upper = pointAt(0.2, 0.24);
      const lower = pointAt(0.15, 0.85);
      const amount = page.locator("#send-amount");
      await amount.evaluate((input) => input.focus({ preventScroll: true }));
      const upperBefore = await brightPixels(page, upper);
      const lowerBefore = await brightPixels(page, lower);

      await page.mouse.move(upper.x, upper.y);
      await expect
        .poll(() => brightPixels(page, upper), { message: `${renderer}: upper tear` })
        .toBeGreaterThan(upperBefore + 65);
      await page.mouse.move(lower.x, lower.y, { steps: 12 });
      const lowerPixels = () => brightPixels(page, lower);
      await expect
        .poll(lowerPixels, { message: `${renderer}: tear below the sky fade` })
        .toBeGreaterThan(lowerBefore + 65);
      if (reducedMotion === "no-preference") {
        await expect
          .poll(() => brightPixels(page, upper), {
            message: `${renderer}: old tear heals`,
            timeout: 6500,
          })
          .toBeLessThanOrEqual(upperBefore + 25);
        assert.ok(
          (await lowerPixels()) > lowerBefore + 65,
          `${renderer}: held hover stays visible`,
        );
      } else if (fallback) {
        assert.equal(await ready.evaluate((svg) => svg.getAnimations({ subtree: true }).length), 0);
      }
      await page.mouse.move(25, 25);
      await expect
        .poll(lowerPixels, {
          message: `${renderer}: tear closes after pointer leaves`,
          timeout: 6500,
        })
        .toBeLessThanOrEqual(lowerBefore + 25);
      assert(await amount.evaluate((input) => input === document.activeElement));
      assert.deepEqual(errors, []);
      console.log(
        `${renderer} (${reducedMotion}): visible tears follow the pointer and close without stealing focus.`,
      );
      await page.close();
    }
  }

  const page = await browser.newPage({ viewport: { width: 1280, height: 920 } });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  const bridge = page.getByRole("region", { name: "Bridge assets" });
  const amount = bridge.getByRole("textbox", { name: "Amount to send" });
  await amount.fill("1.25");
  await page.evaluate(() => {
    window.__bridgeFormBeforeContextLoss = document.querySelector(
      '[aria-labelledby="bridge-heading"]',
    );
  });
  const canvas = page.locator('canvas[data-ready="true"]');
  await canvas.waitFor({ timeout: 90_000 });
  const lost = await canvas.evaluate((element) => {
    const gl = element.getContext("webgl");
    const extension = gl?.getExtension("WEBGL_lose_context");
    if (!extension) return false;
    extension.loseContext();
    return true;
  });
  assert.equal(lost, true, "The browser must support WEBGL_lose_context");
  await page.locator('svg[data-sky-fallback="true"]').waitFor();
  await amount.fill("2.5");
  assert.equal(await amount.inputValue(), "2.5");
  assert.equal(
    await page.evaluate(
      () =>
        document.querySelector('[aria-labelledby="bridge-heading"]') ===
        window.__bridgeFormBeforeContextLoss,
    ),
    true,
    "The bridge form must not remount after decorative context loss",
  );
  await page.getByRole("button", { name: "Choose destination network and token" }).click();
  await page.getByRole("dialog", { name: "Choose a destination" }).waitFor();
  assert.equal(
    await page.evaluate(() => document.querySelector('svg[data-sky-fallback="true"]') !== null),
    true,
    "The SVG fallback must remain active while bridge controls are used",
  );
  await page.keyboard.press("Escape");
  assert.deepEqual(errors, []);
  console.log("WebGL context loss: SVG fallback stays active and bridge controls remain mounted.");
  await page.close();
} finally {
  await browser.close();
}
