// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SkyScene } from "../src/components/sky/SkyScene";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

const renderer = vi.hoisted(() => ({ mountSky: vi.fn() }));

vi.mock("../src/components/sky/sky-renderer", () => renderer);

let intersect: (() => void) | undefined;
let root: Root | undefined;

beforeEach(() => {
  vi.useFakeTimers();
  renderer.mountSky.mockReset();
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      private readonly callback: (entries: { isIntersecting: boolean }[]) => void;
      constructor(callback: (entries: { isIntersecting: boolean }[]) => void) {
        this.callback = callback;
        intersect = () => {
          this.callback([{ isIntersecting: true }]);
        };
      }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
      takeRecords = vi.fn(() => []);
    },
  );
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
  vi.stubGlobal("matchMedia", () => ({
    matches: false,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  Object.defineProperty(Element.prototype, "animate", {
    configurable: true,
    writable: true,
    value: () => ({ cancel: vi.fn(), onfinish: null }),
  });
});

afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  intersect = undefined;
  delete window.__HYPERION_SKY_DIAGNOSTICS__;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (Element.prototype as { animate?: unknown }).animate;
  document.body.innerHTML = "";
});

async function renderScene() {
  document.body.innerHTML = '<div id="host"></div>';
  const host = document.getElementById("host");
  if (!host) throw new Error("Missing host");
  root = createRoot(host);
  await act(async () => {
    root?.render(
      <section id="hero">
        <SkyScene />
      </section>,
    );
    await Promise.resolve();
  });
  const hero = document.getElementById("hero");
  if (!hero) throw new Error("Missing hero");
  hero.getBoundingClientRect = () => ({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 800,
    bottom: 600,
    width: 800,
    height: 600,
    toJSON: () => ({}),
  });
  return hero;
}

async function advance(ms: number) {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
    await Promise.resolve();
  });
}

function expectDiagnostics(hero: HTMLElement, state: string) {
  const canvas = hero.querySelector("canvas");
  const diagnostics = window.__HYPERION_SKY_DIAGNOSTICS__;
  expect(diagnostics).toEqual({ renderer: state });
  expect(Object.isFrozen(diagnostics)).toBe(true);
  expect(Object.keys(diagnostics ?? {})).toEqual(["renderer"]);
  expect(canvas?.dataset.skyRenderer).toBe(state);
  expect(hero.dataset.skyRenderer).toBe(state);
}

describe("SkyScene renderer diagnostics", () => {
  it("reports pending, then webgl, and clears on unmount", async () => {
    renderer.mountSky.mockImplementation((_canvas, _signal, _onFallback, onReady: () => void) => {
      onReady();
      return Promise.resolve(vi.fn());
    });
    const hero = await renderScene();
    expectDiagnostics(hero, "pending");

    intersect?.();
    await advance(350);
    expectDiagnostics(hero, "webgl");

    act(() => root?.unmount());
    root = undefined;
    expect(window.__HYPERION_SKY_DIAGNOSTICS__).toBeUndefined();
    expect(hero.querySelector("canvas")?.dataset.skyRenderer).toBeUndefined();
    expect(hero.dataset.skyRenderer).toBeUndefined();
  });

  it("reports svg-fallback when WebGL is unavailable", async () => {
    renderer.mountSky.mockResolvedValue(undefined);
    const hero = await renderScene();
    intersect?.();
    await advance(350);
    expectDiagnostics(hero, "svg-fallback");
  });

  it("reports paused when the decorative scene is paused and clears on unmount", async () => {
    const hero = await renderScene();
    const control = [...hero.querySelectorAll("button")].find(
      (button) => button.textContent === "Pause sky",
    );
    expect(control).toBeDefined();
    await act(async () => {
      control?.click();
      await Promise.resolve();
    });
    expectDiagnostics(hero, "paused");

    act(() => root?.unmount());
    root = undefined;
    expect(window.__HYPERION_SKY_DIAGNOSTICS__).toBeUndefined();
    expect(hero.dataset.skyRenderer).toBeUndefined();
  });

  it("reports svg-fallback when IntersectionObserver is unavailable", async () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const hero = await renderScene();
    expectDiagnostics(hero, "svg-fallback");

    act(() => root?.unmount());
    root = undefined;
    expect(window.__HYPERION_SKY_DIAGNOSTICS__).toBeUndefined();
    expect(hero.dataset.skyRenderer).toBeUndefined();
  });
});
