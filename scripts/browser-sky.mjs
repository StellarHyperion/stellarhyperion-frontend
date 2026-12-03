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
      window.hyperionSkyPoint = [];
      const draw = WebGLRenderingContext.prototype.drawArrays;
      WebGLRenderingContext.prototype.drawArrays = function (...args) {
        window.hyperionSkyDraws++;
        return draw.apply(this, args);
      };
      const uniform = WebGLRenderingContext.prototype.uniform3f;
      WebGLRenderingContext.prototype.uniform3f = function (...args) {
        window.hyperionSkyPointer = args[3] === 1;
        if (args[3] === 1) window.hyperionSkyPoint = args.slice(1, 3);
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
    await page.locator("canvas[data-ready], svg[data-sky-fallback]").first().waitFor();
    const fallback = (await page.locator("svg[data-sky-fallback]").count()) > 0;
    if (blockWebGl) assert(fallback);
    const amount = page.locator("#send-amount");
    await amount.evaluate((input) => input.focus({ preventScroll: true }));
    const bounds = await page.locator('section[aria-labelledby="bridge-title"]').boundingBox();
    assert(bounds);
    const pointer = { x: bounds.x + bounds.width * 0.18, y: bounds.y + bounds.height * 0.24 };
    await page.mouse.move(pointer.x, pointer.y);
    if (fallback) {
      const rip = page.locator('svg[data-sky-fallback] [data-layer="edge"]').first();
      await rip.waitFor();
      assert((await rip.evaluate((path) => path.getTotalLength())) > 0);
      await page.mouse.move(pointer.x + 64, pointer.y + 48, { steps: 8 });
      assert((await page.locator('svg[data-sky-fallback] [data-layer="edge"]').count()) > 1);
      await rip.waitFor({ state: "detached", timeout: 5000 });
    } else {
      await page.waitForFunction(() => window.hyperionSkyPointer);
      for (const offset of [48, 96, 144]) {
        const previous = await page.evaluate(() => window.hyperionSkyPoint);
        await page.mouse.move(pointer.x + offset, pointer.y + offset / 2, { steps: 5 });
        await page.waitForFunction(([first, second]) => {
          const [x, y] = window.hyperionSkyPoint;
          return (
            window.hyperionSkyPointer && Math.abs(x - first) > 0.04 && Math.abs(y - second) > 0.02
          );
        }, previous);
      }
    }
    assert(await amount.evaluate((input) => input === document.activeElement));
    assert.deepEqual(errors, []);
    console.log(
      `${fallback ? "SVG fallback" : "WebGL"}: moving the pointer keeps tearing the sky while the form retains focus.`,
    );
    await page.close();
  }
} finally {
  await browser.close();
}
