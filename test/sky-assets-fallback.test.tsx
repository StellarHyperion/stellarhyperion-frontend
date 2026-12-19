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
        <h1>From Stellar to your next chain.</h1>
        <button type="button">Review transfer</button>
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

function hasBridgeControl() {
  return [...document.querySelectorAll("button")].some(
    (button) => button.textContent === "Review transfer",
  );
}

describe("SkyScene with decorative assets blocked or delayed", () => {
  it("keeps the hero copy and bridge controls when the renderer cannot load", async () => {
    renderer.mountSky.mockResolvedValue(undefined);
    await renderScene();
    intersect?.();
    await advance(350);

    expect(renderer.mountSky).toHaveBeenCalledOnce();
    expect(document.querySelector("svg[data-sky-fallback]")).not.toBeNull();
    expect(document.querySelector("h1")?.textContent).toBe("From Stellar to your next chain.");
    expect(hasBridgeControl()).toBe(true);
  });

  it("renders the page while the renderer is still pending, then settles into the fallback", async () => {
    let finish: ((stop: undefined) => void) | undefined;
    renderer.mountSky.mockReturnValue(
      new Promise<undefined>((resolve) => {
        finish = resolve;
      }),
    );
    await renderScene();
    intersect?.();
    await advance(350);

    expect(document.querySelector("svg[data-sky-fallback]")).toBeNull();
    expect(document.querySelector("h1")?.textContent).toBe("From Stellar to your next chain.");

    await act(async () => {
      finish?.(undefined);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(document.querySelector("svg[data-sky-fallback]")).not.toBeNull();
  });
});
