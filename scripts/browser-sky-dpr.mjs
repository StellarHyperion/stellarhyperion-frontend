/**
 * The decorative sky must cap its canvas backing store on high-DPI displays without changing
 * the rendering of the text and controls that sit outside it.
 *
 * A device pixel ratio of 3 or 4 multiplies every backing store in the page. For the sky that
 * multiplication is unbounded work for decoration, so `skyFrameBufferSize` caps the ratio and
 * keeps the canvas inside a fixed pixel budget. This script opens the same page at four
 * representative device pixel ratios and checks three things:
 *
 * 1. the canvas backing store matches the capped calculation for its CSS size,
 * 2. it never exceeds the pixel budget, and
 * 3. the heading, amount field and sky control keep the same CSS font size and rounded box at
 *    every ratio, so the cap is scoped to the canvas and has not scaled the page.
 *
 * Read only. It needs a running site, never signs a transaction and never submits anything.
 */
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const origin = process.env.HYPERION_BROWSER_URL ?? "http://localhost:3000/";
const executablePath = process.env.HYPERION_BROWSER_EXECUTABLE;
const softwareGl = process.env.HYPERION_BROWSER_SOFTWARE_GL === "1";
const maxPixelRatio = 1.5;
const pixelBudget = 475_000;
const ratios = [1, 2, 3, 4];

const browser = await chromium.launch({
  executablePath,
  args: softwareGl
    ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
    : [],
});

const sceneMarker = 'canvas[data-ready="true"], svg[data-sky-fallback]';

function expectedFrame(cssWidth, cssHeight, dpr) {
  const ratio = Math.min(maxPixelRatio, dpr, Math.sqrt(pixelBudget / (cssWidth * cssHeight)));
  return {
    ratio,
    width: Math.max(1, Math.floor(cssWidth * ratio)),
    height: Math.max(1, Math.floor(cssHeight * ratio)),
  };
}

/** CSS metrics are read in CSS pixels, so they must not move when the backing store changes. */
function metrics(page) {
  return page.evaluate(() => {
    const read = (element) => {
      if (!element) return null;
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      return {
        fontSize: style.fontSize,
        fontFamily: style.fontFamily,
        width: Math.round(box.width),
        height: Math.round(box.height),
      };
    };
    const skyControl = [...document.querySelectorAll("button")].find((button) =>
      /sky/i.test(button.textContent ?? ""),
    );
    return {
      heading: read(document.getElementById("bridge-title")),
      amount: read(document.getElementById("send-amount")),
      skyControl: read(skyControl),
    };
  });
}

function frame(page) {
  return page.evaluate(() => {
    const canvas = document.querySelector('canvas[data-ready="true"]');
    if (!canvas) return null;
    const scene = document.querySelector(
      'section[aria-labelledby="bridge-title"] > div[aria-hidden="true"]',
    );
    const hero = scene?.parentElement?.getBoundingClientRect();
    const box = canvas.getBoundingClientRect();
    return {
      dpr: devicePixelRatio,
      cssWidth: box.width,
      cssHeight: box.height,
      width: canvas.width,
      height: canvas.height,
      coversHero: hero
        ? Math.abs(box.width - hero.width) <= 1 && Math.abs(box.height - hero.height) <= 1
        : null,
    };
  });
}

const errors = [];
const baseline = new Map();

try {
  for (const dpr of ratios) {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: dpr,
    });
    const page = await context.newPage();
    page.on("pageerror", (error) => errors.push(`${dpr}x: ${error.message}`));
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    await page.locator(sceneMarker).first().waitFor({ timeout: 90_000 });
    await page.evaluate(() => document.fonts.ready);

    const canvas = await frame(page);
    if (canvas) {
      assert.equal(canvas.dpr, dpr, `The page reports the requested ${dpr}x ratio`);
      const expected = expectedFrame(canvas.cssWidth, canvas.cssHeight, dpr);
      assert.equal(
        canvas.width,
        expected.width,
        `${dpr}x: canvas width follows the capped backing store`,
      );
      assert.equal(
        canvas.height,
        expected.height,
        `${dpr}x: canvas height follows the capped backing store`,
      );
      assert.ok(
        canvas.width * canvas.height <= pixelBudget,
        `${dpr}x: canvas stays inside the ${pixelBudget}-pixel budget`,
      );
      assert.equal(canvas.coversHero, true, `${dpr}x: canvas still covers the hero`);
      console.log(
        `${dpr}x: ${canvas.cssWidth}x${canvas.cssHeight} CSS pixels uses a ` +
          `${canvas.width}x${canvas.height} backing store (ratio ${expected.ratio.toFixed(3)}).`,
      );
    } else if (softwareGl) {
      assert.fail(`${dpr}x: software WebGL must produce a WebGL canvas for this check`);
    } else {
      console.log(`${dpr}x: SVG fallback is active, so frame sizing is not checked.`);
    }

    const current = await metrics(page);
    if (baseline.size === 0) {
      baseline.set("heading", current.heading);
      baseline.set("amount", current.amount);
      baseline.set("skyControl", current.skyControl);
      assert.ok(current.heading && current.amount && current.skyControl, "Readable controls exist");
    } else {
      for (const part of ["heading", "amount", "skyControl"]) {
        assert.deepEqual(
          current[part],
          baseline.get(part),
          `${dpr}x: ${part} keeps its CSS size and font`,
        );
      }
    }
    await context.close();
  }

  assert.deepEqual(errors, [], "No page errors during the device pixel ratio sweep");
  console.log(
    "The sky device pixel ratio sweep passed. The canvas is capped; text and controls keep their CSS size.",
  );
} finally {
  await browser.close();
}
