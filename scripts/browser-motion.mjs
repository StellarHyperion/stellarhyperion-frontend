import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const origin = process.env.HYPERION_BROWSER_URL ?? "http://localhost:3000/";
const cdp = process.env.HYPERION_BROWSER_CDP_URL;
const executablePath = process.env.HYPERION_BROWSER_EXECUTABLE;
const browser = cdp
  ? await chromium.connectOverCDP(cdp)
  : await chromium.launch({ executablePath });

async function frame(element, fraction) {
  await element.evaluate(async (node, progress) => {
    const [animation] = node.getAnimations();
    if (!animation) throw new Error("Expected an animation on the motion element");
    animation.pause();
    await animation.ready;
    const timing = animation.effect.getTiming();
    animation.currentTime = timing.delay + timing.duration * progress;
  }, fraction);
}

try {
  for (const width of [1280, 390]) {
    for (const reducedMotion of ["no-preference", "reduce"]) {
      const reduce = reducedMotion === "reduce";
      const page = await browser.newPage({ viewport: { width, height: 900 }, reducedMotion });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(origin, { waitUntil: "domcontentloaded" });
      await page
        .locator("canvas[data-ready], svg[data-sky-fallback]")
        .first()
        .waitFor({ timeout: 90_000 });
      const title = page.getByRole("heading", { name: "From Stellar to your next chain." });
      const rim = page.locator("[data-bridge-rim]");
      const sweep = rim.locator("span");
      const pulse = page.locator("[data-route-signal]");
      const amount = page.getByRole("textbox", { name: "Amount to send" });
      const pick = page.getByRole("button", { name: "Choose destination network and token" });
      assert.equal(await pulse.count(), 0);

      const delays = await title
        .locator("span")
        .evaluateAll((lines) => lines.map((line) => getComputedStyle(line).animationDelay));
      assert.deepEqual(delays, reduce ? ["0s", "0s"] : ["0s", "0.09s"]);
      if (reduce) {
        assert.equal(await rim.isVisible(), false);
      } else {
        await rim.evaluate((node) =>
          Promise.all(node.parentElement.getAnimations().map((animation) => animation.finished)),
        );
        await frame(sweep, 0);
        const atRest = await rim.screenshot();
        await frame(sweep, 0.36);
        const firstPass = await rim.screenshot();
        assert.ok(!firstPass.equals(atRest), "The edge light must be visible");
        await frame(sweep, 0.66);
        assert.ok(
          !(await rim.screenshot()).equals(firstPass),
          "The light must travel along the edge",
        );
        await frame(sweep, 1);
      }

      await pick.click();
      const destination = page.getByRole("dialog", { name: "Choose a destination" });
      await destination.waitFor();
      await page.keyboard.press("Escape");
      await destination.waitFor({ state: "hidden" });
      await amount.fill("2.5");
      await pick.click();
      await destination.getByRole("button", { name: /Circle CCTP delivers native USDC/ }).click();
      await destination.waitFor({ state: "hidden" });
      await pulse.waitFor({ state: "attached" });
      assert.equal(await amount.inputValue(), "2.5");
      await title.waitFor();
      assert.equal(
        await page.evaluate(() => document.documentElement.scrollWidth > innerWidth),
        false,
      );

      if (reduce) {
        assert.equal(await pulse.isVisible(), false);
        assert.equal(await pulse.evaluate((node) => node.getAnimations().length), 0);
      } else {
        await pulse.scrollIntoViewIfNeeded();
        await frame(pulse, 0.35);
        const lit = await pulse.screenshot();
        assert.ok(Number(await pulse.evaluate((node) => getComputedStyle(node).opacity)) > 0.75);
        await frame(pulse, 1);
        assert.equal(await pulse.evaluate((node) => getComputedStyle(node).opacity), "0");
        assert.ok(!(await pulse.screenshot()).equals(lit), "The scanline pulse must be visible");
      }
      assert.deepEqual(errors, []);
      console.log(
        `${width}px (${reducedMotion}): headline, edge light, and route change verified.`,
      );
      await page.close();
    }
  }
} finally {
  await browser.close();
}
