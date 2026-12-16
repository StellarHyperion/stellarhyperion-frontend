/**
 * The landing scene must not carry layout at any supported width.
 *
 * The sky is decoration: it sits behind the hero, ignores pointer input and never joins the
 * accessibility tree. That only holds if it also stays out of the layout, before and after a
 * renderer starts, and if a resize that replaces one renderer with another does not move the
 * wallet or the form. This script resizes one live page through the widths the other browser
 * scripts already treat as supported and checks three things at each one:
 *
 * 1. the wallet and the form sit exactly where they sit when the scene is never mounted, so
 *    the decoration contributes no layout,
 * 2. resizing away and back returns the same boxes within a pixel and keeps the same renderer
 *    running, so a resize neither shifts the content nor drops the scene,
 * 3. a focused amount field stays focused and fully inside the viewport.
 *
 * Read only. It needs a running site, never signs a transaction and never submits anything.
 */
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const origin = process.env.HYPERION_BROWSER_URL ?? "http://localhost:3000/";
const executablePath = process.env.HYPERION_BROWSER_EXECUTABLE;
const softwareGl = process.env.HYPERION_BROWSER_SOFTWARE_GL === "1";

const browser = await chromium.launch({
  executablePath,
  args: softwareGl
    ? ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
    : [],
});

/** The supported widths, matching the mobile and desktop viewports used by the other scripts. */
const widths = [
  { width: 320, height: 640, label: "320 mobile" },
  { width: 390, height: 844, label: "390 mobile" },
  { width: 640, height: 900, label: "640 zoomed desktop" },
  { width: 768, height: 1024, label: "768 tablet" },
  { width: 1280, height: 1000, label: "1280 desktop" },
  { width: 1440, height: 900, label: "1440 desktop" },
];

const sceneMarker = 'canvas[data-ready="true"], svg[data-sky-fallback]';

/**
 * Boxes for the parts a visitor reads, rounded to whole pixels because subpixel noise is not a
 * layout shift, plus the horizontal overflow that would mean a width is not supported.
 */
function layout(page) {
  return page.evaluate(() => {
    const box = (element) => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return [rect.x, rect.y, rect.width, rect.height].map((value) => Math.round(value));
    };
    const wallet = [...document.querySelectorAll("button")].find((button) =>
      (button.getAttribute("aria-label") ?? button.textContent ?? "").includes("wallet"),
    );
    return {
      hero: box(document.querySelector('section[aria-labelledby="bridge-title"]')),
      panel: box(document.querySelector('section[aria-labelledby="bridge-heading"]')),
      amount: box(document.getElementById("send-amount")),
      wallet: box(wallet),
      overflow: document.documentElement.scrollWidth > innerWidth,
    };
  });
}

/** The decoration's own contract, read from the computed style of the element it renders into. */
function sceneContract(page) {
  return page.evaluate(() => {
    const scene = document.querySelector(
      'section[aria-labelledby="bridge-title"] > div[aria-hidden="true"]',
    );
    if (!scene) return null;
    const style = getComputedStyle(scene);
    const hero = scene.parentElement.getBoundingClientRect();
    const own = scene.getBoundingClientRect();
    return {
      position: style.position,
      pointerEvents: style.pointerEvents,
      ariaHidden: scene.getAttribute("aria-hidden"),
      coversHero: [
        own.x - hero.x,
        own.y - hero.y,
        own.width - hero.width,
        own.height - hero.height,
      ].every((value) => Math.abs(value) <= 1),
      canvasFocusable: [...scene.querySelectorAll("canvas, svg")].some(
        (element) => element.tabIndex >= 0 || element.hasAttribute("tabindex"),
      ),
    };
  });
}

/**
 * Boxes are read after the page has had a frame to settle, because a resize repaints content in
 * the next frame and comparing a box mid-reflow would measure the old layout, not the new one.
 */
async function settle(page) {
  await page.evaluate(
    () =>
      new Promise((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(resolve));
      }),
  );
  await page.waitForTimeout(150);
}

async function rendererAt(page) {
  const marker = page.locator(sceneMarker).first();
  await marker.waitFor({ timeout: 90_000 });
  return (await marker.getAttribute("data-sky-fallback")) === "true" ? "SVG fallback" : "WebGL";
}

async function open(page, viewport) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await page.goto(origin, { waitUntil: "domcontentloaded" });
  const renderer = await rendererAt(page);
  await page.evaluate(() => document.fonts.ready);
  return renderer;
}

const errors = [];

try {
  const scenePage = await browser.newPage({ viewport: widths[widths.length - 1] });
  scenePage.on("pageerror", (error) => errors.push(error.message));

  // The same site with the scene never mounted: `SkyScene` returns early when the platform has
  // no IntersectionObserver, which leaves the decoration exactly as inert as a page that
  // never asked for one. This is the layout the scene has to match.
  const barePage = await browser.newPage({ viewport: widths[widths.length - 1] });
  await barePage.addInitScript(() => {
    Object.defineProperty(window, "IntersectionObserver", { value: undefined, configurable: true });
  });

  for (const viewport of widths) {
    const renderer = await open(scenePage, viewport);
    const active = await layout(scenePage);
    assert.equal(active.overflow, false, `No horizontal overflow at ${viewport.label}`);
    assert.ok(
      active.hero && active.panel && active.amount && active.wallet,
      `Wallet and form render at ${viewport.label}`,
    );

    const contract = await sceneContract(scenePage);
    assert.ok(contract, `Scene renders into the hero at ${viewport.label}`);
    assert.equal(contract.position, "absolute", `Scene is out of flow at ${viewport.label}`);
    assert.equal(
      contract.pointerEvents,
      "none",
      `Scene takes no pointer input at ${viewport.label}`,
    );
    assert.equal(
      contract.ariaHidden,
      "true",
      `Scene stays out of the accessibility tree at ${viewport.label}`,
    );
    assert.equal(
      contract.coversHero,
      true,
      `Scene covers the hero it decorates at ${viewport.label}`,
    );
    assert.equal(
      contract.canvasFocusable,
      false,
      `Scene canvas is not focusable at ${viewport.label}`,
    );

    // 1. The decoration contributes no layout.
    await barePage.setViewportSize({ width: viewport.width, height: viewport.height });
    await barePage.goto(origin, { waitUntil: "networkidle" });
    assert.equal(
      await barePage.locator(sceneMarker).count(),
      0,
      `No renderer mounts without IntersectionObserver at ${viewport.label}`,
    );
    const bare = await layout(barePage);
    for (const part of ["hero", "panel", "wallet", "amount"]) {
      assert.deepEqual(
        active[part],
        bare[part],
        `${part} matches the layout without the scene at ${viewport.label}`,
      );
    }
    assert.equal(
      bare.overflow,
      false,
      `No horizontal overflow without the scene at ${viewport.label}`,
    );

    // 2. A resize round trip returns the same boxes and keeps a renderer running.
    for (const other of widths) {
      await scenePage.setViewportSize({ width: other.width, height: other.height });
      await settle(scenePage);
      assert.equal(
        await scenePage.locator(sceneMarker).count(),
        1,
        `${renderer} survives the resize to ${other.label}`,
      );
    }
    await scenePage.setViewportSize({ width: viewport.width, height: viewport.height });
    await settle(scenePage);
    const returned = await layout(scenePage);
    for (const part of ["hero", "panel", "wallet", "amount"]) {
      assert.deepEqual(
        returned[part],
        active[part],
        `${part} returns unchanged at ${viewport.label}`,
      );
    }
    assert.equal(
      (await scenePage.locator(sceneMarker).first().getAttribute("data-sky-fallback")) === "true"
        ? "SVG fallback"
        : "WebGL",
      renderer,
      `Resizing does not swap renderers at ${viewport.label}`,
    );

    // 3. A focused control stays focused and stays visible across the same resizes.
    await scenePage.locator("#send-amount").focus();
    for (const other of widths) {
      await scenePage.setViewportSize({ width: other.width, height: other.height });
      await settle(scenePage);
      const focused = await scenePage.evaluate(() => {
        const input = document.getElementById("send-amount");
        const { left, top, right, bottom } = input.getBoundingClientRect();
        return {
          focused: document.activeElement === input,
          inside: left >= 0 && top >= 0 && right <= innerWidth && bottom <= innerHeight,
        };
      });
      assert.equal(focused.focused, true, `Amount stays focused at ${other.label}`);
      assert.equal(focused.inside, true, `Focused amount stays visible at ${other.label}`);
    }
    await scenePage.setViewportSize({ width: viewport.width, height: viewport.height });

    console.log(
      `${viewport.label} (${renderer}): wallet and form stay put, focused amount stays visible.`,
    );
  }

  assert.deepEqual(errors, [], "No page errors during the resize sweep");
  console.log("The sky resize sweep passed. This is a layout claim, not a frame-timing claim.");
} finally {
  await browser.close();
}
