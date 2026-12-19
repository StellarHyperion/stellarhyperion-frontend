/**
 * The sky artwork is decoration. Blocking or delaying it must not hold up the hero copy or the
 * bridge controls, and the scene must settle into a stable empty or fallback state instead of
 * shifting the page around.
 *
 * This script drives an already running site. It is read only: it never signs a transaction and
 * never submits anything.
 *
 *   npm run dev
 *   npm run test:browser:sky-assets
 */
import assert from "node:assert/strict";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox } from "@playwright/test";

/** Copy and controls a visitor needs before the decoration is allowed to matter. */
export const CRITICAL_CONTENT = [
  { role: "heading", name: "From Stellar to your next chain." },
  { role: "heading", name: "Bridge assets" },
  { role: "textbox", name: "Amount to send" },
  { role: "button", name: "Review transfer" },
];

export const SCENE_SELECTOR = 'section[aria-labelledby="bridge-title"] > div[aria-hidden="true"]';
export const SCENE_MARKER = 'canvas[data-ready="true"], svg[data-sky-fallback]';

/** How the decorative artwork is held back, and how long the page may take to stay usable. */
export const ASSET_MODES = [
  { name: "blocked", abort: true, delayMs: 0 },
  { name: "delayed", abort: false, delayMs: 1_500 },
];
export const CRITICAL_BUDGET_MS = 5_000;
export const SCENE_SETTLE_MS = 30_000;

export function isDecorativeAssetRequest(urlString) {
  try {
    const { pathname } = new URL(urlString);
    return pathname.startsWith("/sky/");
  } catch {
    return false;
  }
}

export function layoutSnapshot() {
  const box = (element) => {
    if (!element) return null;
    const rect = element.getBoundingClientRect();
    return [rect.x, rect.y, rect.width, rect.height].map((value) => Math.round(value));
  };
  const scene = document.querySelector(
    'section[aria-labelledby="bridge-title"] > div[aria-hidden="true"]',
  );
  const style = scene ? getComputedStyle(scene) : null;
  return {
    hero: box(document.querySelector('section[aria-labelledby="bridge-title"]')),
    panel: box(document.querySelector('section[aria-labelledby="bridge-heading"]')),
    amount: box(document.getElementById("send-amount")),
    overflow: document.documentElement.scrollWidth > innerWidth,
    scenePointerEvents: style?.pointerEvents ?? null,
    sceneAriaHidden: scene?.getAttribute("aria-hidden") ?? null,
  };
}

export async function runSkyAssetCheck({
  origin = process.env.HYPERION_BROWSER_URL ?? "http://127.0.0.1:3100",
  engine = process.env.HYPERION_BROWSER ?? "chromium",
  executablePath = process.env.HYPERION_BROWSER_EXECUTABLE,
  mode = ASSET_MODES[0],
  budgetMs = CRITICAL_BUDGET_MS,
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
    page.on("pageerror", (error) => errors.push(error.message));
    const held = [];
    await page.route("**/*", async (route) => {
      if (!isDecorativeAssetRequest(route.request().url())) {
        await route.continue();
        return;
      }
      held.push(route.request().url());
      if (mode.abort) {
        await route.abort();
        return;
      }
      await new Promise((hold) => setTimeout(hold, mode.delayMs));
      await route.continue().catch(() => undefined);
    });

    const started = Date.now();
    await page.goto(origin, { waitUntil: "domcontentloaded" });
    for (const content of CRITICAL_CONTENT) {
      await page.getByRole(content.role, { name: content.name, exact: true }).waitFor({
        state: "visible",
        timeout: budgetMs,
      });
    }
    const criticalMs = Date.now() - started;
    assert.ok(
      criticalMs <= budgetMs,
      `Critical content took ${criticalMs} ms with sky assets ${mode.name}, budget ${budgetMs} ms.`,
    );

    const beforeScene = await page.evaluate(layoutSnapshot);
    await page.locator(SCENE_MARKER).first().waitFor({ timeout: SCENE_SETTLE_MS });
    await page.waitForTimeout(600);
    const afterScene = await page.evaluate(layoutSnapshot);

    assert.deepEqual(
      { hero: afterScene.hero, panel: afterScene.panel, amount: afterScene.amount },
      { hero: beforeScene.hero, panel: beforeScene.panel, amount: beforeScene.amount },
      "The scene must not move critical content once it settles.",
    );
    assert.equal(
      afterScene.overflow,
      false,
      "Held back artwork must not create horizontal overflow.",
    );
    assert.equal(afterScene.scenePointerEvents, "none", "The scene must ignore pointer input.");
    assert.equal(
      afterScene.sceneAriaHidden,
      "true",
      "The scene must stay out of the accessibility tree.",
    );
    assert.deepEqual(errors, [], "Uncaught browser errors");

    console.log(
      `${engine}: sky assets ${mode.name}, ${held.length} request(s) held, critical content in ${criticalMs} ms, layout stable.`,
    );
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  for (const mode of ASSET_MODES) await runSkyAssetCheck({ mode });
}
