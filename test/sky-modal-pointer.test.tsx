// @vitest-environment jsdom

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mountSkyFallback } from "../src/components/sky/sky-fallback";
import { decorativePointerBlocked } from "../src/components/sky/pointer-gate";
import { SkyScene } from "../src/components/sky/SkyScene";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

interface PointerInit extends MouseEventInit {
  pointerType?: string;
}

class TestPointerEvent extends MouseEvent {
  readonly pointerType: string;
  constructor(type: string, init: PointerInit = {}) {
    super(type, init);
    this.pointerType = init.pointerType ?? "mouse";
  }
}

const bounds = {
  x: 0,
  y: 0,
  left: 0,
  top: 0,
  right: 800,
  bottom: 600,
  width: 800,
  height: 600,
  toJSON: () => ({}),
};

const stops: (() => void)[] = [];
let root: Root | undefined;

function stageMarkup() {
  document.body.innerHTML = `
    <section id="stage"><div aria-hidden="true"><svg id="overlay"></svg></div></section>
    <dialog id="wallet-modal"><button type="button" id="wallet-action">Close wallet</button></dialog>
    <dialog id="review-modal"><button type="button" id="review-action">Confirm</button></dialog>
  `;
  const stage = document.getElementById("stage");
  if (!stage) throw new Error("Missing stage");
  stage.getBoundingClientRect = () => bounds;
  const overlay = document.getElementById("overlay");
  if (!(overlay instanceof SVGSVGElement)) throw new Error("Missing overlay");
  return { stage, overlay };
}

function pointer(target: Element, type: string, pointerType: "mouse" | "touch", buttons = 0) {
  target.dispatchEvent(
    new TestPointerEvent(type, {
      clientX: 120,
      clientY: 140,
      buttons,
      bubbles: true,
      pointerType,
    }),
  );
}

function openDialog(id: string) {
  document.getElementById(id)?.setAttribute("open", "");
}

function closeDialog(id: string) {
  document.getElementById(id)?.removeAttribute("open");
}

async function settleMutations() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.stubGlobal("PointerEvent", TestPointerEvent);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
      takeRecords = vi.fn(() => []);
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
  for (const stop of stops.splice(0)) stop();
  vi.unstubAllGlobals();
  delete (Element.prototype as { animate?: unknown }).animate;
  document.body.innerHTML = "";
});

describe("decorative pointer gate", () => {
  it("treats any open native dialog as owning the pointer", () => {
    stageMarkup();
    expect(decorativePointerBlocked()).toBe(false);
    openDialog("wallet-modal");
    expect(decorativePointerBlocked()).toBe(true);
    closeDialog("wallet-modal");
    openDialog("review-modal");
    expect(decorativePointerBlocked()).toBe(true);
    closeDialog("review-modal");
    expect(decorativePointerBlocked()).toBe(false);
  });

  it("keeps mouse and touch effects off the page while a wallet modal is open", async () => {
    const { stage, overlay } = stageMarkup();
    stops.push(mountSkyFallback(stage, overlay));

    pointer(stage, "pointermove", "mouse");
    expect(overlay.childElementCount).toBe(2);

    openDialog("wallet-modal");
    await settleMutations();
    expect(overlay.childElementCount).toBe(0);

    pointer(stage, "pointermove", "mouse");
    pointer(stage, "pointerdown", "touch", 1);
    expect(overlay.childElementCount).toBe(0);

    closeDialog("wallet-modal");
    pointer(stage, "pointermove", "mouse");
    expect(overlay.childElementCount).toBe(2);
  });

  it("keeps effects off the page while a review modal is open and dismisses touch normally", async () => {
    const { stage, overlay } = stageMarkup();
    stops.push(mountSkyFallback(stage, overlay));

    openDialog("review-modal");
    await settleMutations();
    pointer(stage, "pointerdown", "touch", 1);
    pointer(stage, "pointermove", "mouse");
    expect(overlay.childElementCount).toBe(0);

    closeDialog("review-modal");
    pointer(stage, "pointerdown", "touch", 1);
    expect(overlay.childElementCount).toBe(2);
    pointer(stage, "pointerup", "touch", 0);
    expect(overlay.childElementCount).toBe(1);
  });

  it("leaves dialog interactions unchanged", async () => {
    const { stage, overlay } = stageMarkup();
    stops.push(mountSkyFallback(stage, overlay));
    const action = document.getElementById("wallet-action");
    const clicks = vi.fn();
    action?.addEventListener("click", clicks);

    openDialog("wallet-modal");
    await settleMutations();
    action?.dispatchEvent(new MouseEvent("click", { bubbles: true }));

    expect(clicks).toHaveBeenCalledOnce();
    expect(overlay.childElementCount).toBe(0);
  });
});

describe("SkyScene modal guard", () => {
  it("does not mount the decorative fallback from a pointer behind an open dialog", async () => {
    document.body.innerHTML = `
      <div id="host"></div>
      <dialog id="review-modal" open><button type="button">Confirm</button></dialog>
    `;
    const host = document.getElementById("host");
    if (!host) throw new Error("Missing host");
    root = createRoot(host);
    await act(async () => {
      root?.render(
        <section id="hero">
          <SkyScene />
          <p id="critical">Critical bridge copy</p>
          <button type="button" id="control">
            Review transfer
          </button>
        </section>,
      );
      await Promise.resolve();
    });
    const hero = document.getElementById("hero");
    if (!hero) throw new Error("Missing hero");
    hero.getBoundingClientRect = () => bounds;

    pointer(hero, "pointermove", "mouse");
    expect(document.querySelector("svg[data-sky-fallback]")).toBeNull();
    expect(document.getElementById("critical")?.textContent).toBe("Critical bridge copy");
    expect(document.getElementById("control")?.textContent).toBe("Review transfer");

    closeDialog("review-modal");
    await settleMutations();
    pointer(hero, "pointermove", "mouse");
    expect(document.querySelector("svg[data-sky-fallback]")).not.toBeNull();
  });
});
