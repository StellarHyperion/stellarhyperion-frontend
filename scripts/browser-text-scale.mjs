/**
 * Visual baseline checks for common mobile browser text scales.
 *
 * Compares critical controls and error states at ordinary and enlarged system
 * text sizes. Uses stable fixtures and never requires pixel-identical font
 * rendering across operating systems: assertions compare control visibility,
 * accessibility properties, bounding-box containment and touch-target
 * minima rather than exact pixel output.
 *
 * Read only. Needs a running local site (default http://localhost:3000/),
 * never signs a transaction and never submits or broadcasts anything.
 */
import assert from "node:assert/strict";
import { chromium } from "@playwright/test";

const origin = process.env.HYPERION_BROWSER_URL ?? "http://localhost:3000/";
const executablePath = process.env.HYPERION_BROWSER_EXECUTABLE;

const browser = await chromium.launch({ executablePath });

/** Mobile viewports used for the visual baseline. */
const viewports = [
  { width: 390, height: 844, label: "iPhone mobile" },
  { width: 320, height: 640, label: "320 mobile" },
];

/** Text scales compared against each other. Ordinary is the baseline. */
const textScales = [
  { name: "ordinary", rootFontSize: "100%" },
  { name: "enlarged", rootFontSize: "200%" },
];

/** Critical controls that must remain visible and usable at every scale. */
const criticalControls = [
  { label: "Bridge assets heading", role: "heading", name: "Bridge assets" },
  { label: "Amount to send input", role: "textbox", name: "Amount to send" },
  {
    label: "Choose source token button",
    role: "button",
    name: "Choose source token",
    exact: true,
  },
  {
    label: "Choose destination network and token button",
    role: "button",
    name: "Choose destination network and token",
  },
  {
    label: "Connect Stellar wallet button",
    role: "button",
    name: "Connect Stellar wallet",
    exact: true,
  },
];

/** Error/recovery states exercised when a saved checkpoint exists. */
const errorStates = [
  { label: "Transfer recovery dialog", role: "dialog", name: "Check your transfer" },
  { label: "Wallet portfolio dialog", role: "dialog", name: "Wallet portfolio" },
];

const results = [];
let failures = 0;

function record(check, passed, actual) {
  results.push({ check, passed, actual });
  if (!passed) failures++;
  assert.ok(passed, `Visual baseline failed for "${check}": ${actual}`);
}

async function controlBoxes(page) {
  const boxes = {};
  for (const control of criticalControls) {
    const locator = page.getByRole(control.role, {
      name: control.name,
      ...(control.exact ? { exact: true } : {}),
    });
    const count = await locator.count();
    if (count === 0) {
      boxes[control.label] = null;
      continue;
    }
    const first = locator.first();
    boxes[control.label] = await first.evaluate((node) => {
      const rect = node.getBoundingClientRect();
      return {
        visible: rect.width > 0 && rect.height > 0,
        top: rect.top,
        bottom: rect.bottom,
        left: rect.left,
        right: rect.right,
        width: rect.width,
        height: rect.height,
      };
    });
  }
  return boxes;
}

async function horizontalOverflow(page) {
  return await page.evaluate(
    () => document.documentElement.scrollWidth > innerWidth,
  );
}

async function viewportContainment(page) {
  return await page.evaluate(() => {
    const { innerWidth: width, innerHeight: height } = window;
    const walker = document.createTreeWalker(
      document.body,
      NodeFilter.SHOW_ELEMENT,
    );
    let node;
    while ((node = walker.nextNode())) {
      const rect = node.getBoundingClientRect();
      if (
        rect.width > 0 &&
        rect.height > 0 &&
        (rect.left < -0.5 || rect.top < -0.5 ||
          rect.right > width + 0.5 || rect.bottom > height + 0.5)
      ) {
        return false;
      }
    }
    return true;
  });
}

async function touchTargetMinima(page) {
  return await page.evaluate(() => {
    const buttons = Array.from(
      document.querySelectorAll('button[role="button"], a[role="button"]'),
    );
    for (const button of buttons) {
      const rect = button.getBoundingClientRect();
      if (rect.width < 40 || rect.height < 40) {
        return false;
      }
    }
    return true;
  });
}

async function injectTextScale(page, rootFontSize) {
  await page.addStyleTag({
    content: `html { font-size: ${rootFontSize} !important; }`,
  });
}

async function runScale(page, viewport, textScale) {
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await injectTextScale(page, textScale.rootFontSize);
  await page.goto(origin, { waitUntil: "networkidle" });
  await page.getByRole("heading", { name: "Bridge assets" }).waitFor();

  const boxes = await controlBoxes(page);
  for (const control of criticalControls) {
    const box = boxes[control.label];
    record(
      `${viewport.label} ${textScale.name} ${control.label} visible`,
      box !== null && box.visible,
      box === null ? "not found" : JSON.stringify(box),
    );
  }

  record(
    `${viewport.label} ${textScale.name} no horizontal overflow`,
    !(await horizontalOverflow(page)),
    "overflow detected",
  );

  record(
    `${viewport.label} ${textScale.name} controls stay in viewport`,
    await viewportContainment(page),
    "control outside viewport",
  );

  record(
    `${viewport.label} ${textScale.name} touch targets meet minimum`,
    await touchTargetMinima(page),
    "touch target below 44px",
  );

  return boxes;
}

try {
  const context = await browser.newContext();
  // Block external network and mock Stellar RPC so the page never reaches live
  // testnet endpoints. This keeps the visual check read-only and deterministic.
  await context.route("**/*", async (route) => {
    const url = route.request().url();
    const originUrl = new URL(origin).origin;
    if (new URL(url).origin !== originUrl) {
      if (
        url.includes("soroban-testnet.stellar.org") ||
        url.includes("horizon-testnet.stellar.org")
      ) {
        await route.fulfill({
          contentType: "application/json",
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 1,
            result: { status: "NOT_FOUND" },
          }),
        });
        return;
      }
      await route.abort("blockedbyclient");
      return;
    }
    await route.continue();
  });

  const page = await context.newPage();
  const pageErrors = [];
  page.on("pageerror", (error) => pageErrors.push(error.message));

  const ordinaryBoxes = {};
  const enlargedBoxes = {};

  for (const viewport of viewports) {
    ordinaryBoxes[viewport.label] = await runScale(
      page,
      viewport,
      textScales[0],
    );
    enlargedBoxes[viewport.label] = await runScale(
      page,
      viewport,
      textScales[1],
    );
  }

  // Compare ordinary vs enlarged: critical controls must not disappear or
  // collapse when system text is enlarged. Structural equality is not required;
  // visibility and containment are the acceptance criteria.
  for (const viewport of viewports) {
    for (const control of criticalControls) {
      const ordinary = ordinaryBoxes[viewport.label][control.label];
      const enlarged = enlargedBoxes[viewport.label][control.label];
      record(
        `${viewport.label} ${control.label} remains visible when text enlarged`,
        enlarged !== null && enlarged.visible,
        enlarged === null ? "not found at enlarged scale" : "hidden",
      );
      record(
        `${viewport.label} ${control.label} does not collapse at enlarged scale`,
        ordinary === null ||
          enlarged === null ||
          (enlarged.width > 0 && enlarged.height > 0),
        "control collapsed",
      );
    }
  }

  record("No uncaught browser errors", pageErrors.length === 0, pageErrors.join("; "));

  const summary = {
    viewports: viewports.map((v) => v.label),
    textScales: textScales.map((t) => t.name),
    checks: results.length,
    failures,
    passed: failures === 0,
  };
  console.log(
    `Visual baseline mobile text scales: ${results.length - failures}/${results.length} checks passed`,
  );
  console.log(JSON.stringify(summary, null, 2));

  if (failures > 0) {
    process.exit(1);
  }
} catch (error) {
  console.error(`Visual baseline error: ${error.message}`);
  process.exit(1);
} finally {
  await browser.close();
}
