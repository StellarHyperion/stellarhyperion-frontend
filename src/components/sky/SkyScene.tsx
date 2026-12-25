"use client";

import { useEffect, useRef, useState } from "react";
import { mountSkyFallback } from "./sky-fallback";
import { decorativePointerBlocked, watchModalOpening } from "./pointer-gate";
import styles from "./SkyScene.module.css";

type SkyRendererState = "paused" | "pending" | "webgl" | "svg-fallback";

type SkyDiagnostics = Readonly<{
  renderer: SkyRendererState;
}>;

declare global {
  interface Window {
    __HYPERION_SKY_DIAGNOSTICS__?: SkyDiagnostics;
  }
}

function publishSkyDiagnostics(
  element: HTMLCanvasElement,
  stage: HTMLElement,
  renderer: SkyRendererState,
) {
  element.dataset.skyRenderer = renderer;
  stage.dataset.skyRenderer = renderer;
  const diagnostics: SkyDiagnostics = Object.freeze({ renderer });
  window.__HYPERION_SKY_DIAGNOSTICS__ = diagnostics;
  if (process.env.NODE_ENV !== "production") {
    console.debug("[sky] renderer", renderer);
  }
}

function clearSkyDiagnostics(element: HTMLCanvasElement, stage: HTMLElement) {
  delete element.dataset.skyRenderer;
  delete stage.dataset.skyRenderer;
  delete window.__HYPERION_SKY_DIAGNOSTICS__;
}

export function SkyScene() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const fallback = useRef<SVGSVGElement>(null);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const element = canvas.current;
    const overlay = fallback.current;
    const stage = element?.parentElement?.parentElement;
    if (!element || !overlay || !stage) return;

    if (paused) {
      publishSkyDiagnostics(element, stage, "paused");
      return () => {
        clearSkyDiagnostics(element, stage);
      };
    }

    publishSkyDiagnostics(element, stage, "pending");
    if (typeof IntersectionObserver === "undefined") {
      publishSkyDiagnostics(element, stage, "svg-fallback");
      return () => {
        clearSkyDiagnostics(element, stage);
      };
    }
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
      ?.saveData;
    const abort = new AbortController();
    let stopWebGl: (() => void) | undefined;
    let stopFallback: (() => void) | undefined;
    let pointer: PointerEvent | undefined;
    let defer: number | undefined;
    const startFallback = () => {
      if (!stopFallback && !abort.signal.aborted && !element.dataset.ready) {
        publishSkyDiagnostics(element, stage, "svg-fallback");
        stopFallback = mountSkyFallback(stage, overlay, pointer);
      }
    };
    const rememberPointer = (event: PointerEvent) => {
      if (element.dataset.ready) return;
      if (decorativePointerBlocked()) {
        pointer = undefined;
        return;
      }
      pointer = event;
      startFallback();
    };
    stage.addEventListener("pointerenter", rememberPointer, {
      passive: true,
      signal: abort.signal,
    });
    stage.addEventListener("pointermove", rememberPointer, { passive: true, signal: abort.signal });
    stage.addEventListener("pointerdown", rememberPointer, { passive: true, signal: abort.signal });
    stage.addEventListener(
      "pointerleave",
      () => {
        pointer = undefined;
      },
      { signal: abort.signal },
    );
    watchModalOpening(() => {
      pointer = undefined;
    }, abort.signal);
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      if (saveData) {
        startFallback();
        return;
      }
      defer = window.setTimeout(() => {
        void import("./sky-renderer")
          .then(async ({ mountSky }) => {
            if (abort.signal.aborted) return;
            stopWebGl = await mountSky(
              element,
              abort.signal,
              startFallback,
              () => {
                stopFallback?.();
                stopFallback = undefined;
                pointer = undefined;
                publishSkyDiagnostics(element, stage, "webgl");
              },
              () => pointer,
            );
            if (!stopWebGl) startFallback();
          })
          .catch(() => {
            delete element.dataset.ready;
            startFallback();
          });
      }, 350);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      window.clearTimeout(defer);
      abort.abort();
      stopWebGl?.();
      stopFallback?.();
      clearSkyDiagnostics(element, stage);
    };
  }, [paused]);

  return (
    <>
      <div className={styles.scene} aria-hidden="true">
        <canvas ref={canvas} className={styles.canvas} />
        <svg ref={fallback} className={styles.fallback} focusable="false" />
      </div>
      <button
        className={styles.control}
        type="button"
        onClick={() => {
          setPaused((current) => !current);
        }}
      >
        {paused ? "Resume sky" : "Pause sky"}
      </button>
    </>
  );
}
