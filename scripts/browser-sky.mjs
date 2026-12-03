import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const origin = process.env.HYPERION_BROWSER_URL ?? "http://localhost:3000/";
const cdp = process.env.HYPERION_BROWSER_CDP_URL;
const executablePath = process.env.HYPERION_BROWSER_EXECUTABLE;
const browser = cdp
  ? await chromium.connectOverCDP(cdp)
  : await chromium.launch(executablePath ? { executablePath } : {});

try {
  for (const blockWebGl of [false, true]) {
    const page = await browser.newPage({
      viewport: { width: 1280, height: 920 },
      reducedMotion: "no-preference",
    });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.addInitScript((block) => {
      window.hyperionSkyDraws = 0;
      window.hyperionSkyPointer = false;
      const draw = WebGLRenderingContext.prototype.drawArrays;
      WebGLRenderingContext.prototype.drawArrays = function (...args) {
        window.hyperionSkyDraws++;
        return draw.apply(this, args);
      };
      const uniform = WebGLRenderingContext.prototype.uniform3f;
      WebGLRenderingContext.prototype.uniform3f = function (...args) {
        window.hyperionSkyPointer = args[3] === 1;
        return uniform.apply(this, args);
      };
      if (block) {
        const context = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (kind, ...args) {
          return kind === "webgl" ? null : context.call(this, kind, ...args);
        };
      }
    }, blockWebGl);
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.locator("canvas[data-ready], svg[data-sky-fallback]").waitFor();
    const fallback = (await page.locator("svg[data-sky-fallback]").count()) > 0;
    if (blockWebGl) assert(fallback);
    const amount = page.locator("#send-amount");
    await amount.evaluate((input) => input.focus({ preventScroll: true }));
    if (!fallback) {
      await page.waitForTimeout(160);
      const paused = await page.evaluate(() => window.hyperionSkyDraws);
      await page.waitForTimeout(180);
      assert.equal(await page.evaluate(() => window.hyperionSkyDraws), paused);
    }
    const bounds = await page.locator('section[aria-labelledby="bridge-title"]').boundingBox();
    assert(bounds);
    const pointer = { x: bounds.x + bounds.width * 0.18, y: bounds.y + bounds.height * 0.24 };
    await page.mouse.move(pointer.x, pointer.y);
    if (fallback) {
      const rip = page.locator('svg[data-sky-fallback] [data-layer="edge"]').first();
      await rip.waitFor();
      assert((await rip.evaluate((path) => path.getTotalLength())) > 0);
      await rip.waitFor({ state: "detached", timeout: 5000 });
    } else {
      await page.waitForFunction(() => window.hyperionSkyPointer);
    }
    assert(await amount.evaluate((input) => input === document.activeElement));
    assert.deepEqual(errors, []);
    console.log(`${fallback ? "SVG fallback" : "WebGL"}: hover works without blurring the form.`);
    await page.close();
  }
} finally {
  await browser.close();
}
