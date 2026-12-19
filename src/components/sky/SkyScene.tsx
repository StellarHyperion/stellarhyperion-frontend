"use client";

import { useEffect, useRef, useState } from "react";
import { mountSkyFallback } from "./sky-fallback";
import { decorativePointerBlocked, watchModalOpening } from "./pointer-gate";
import styles from "./SkyScene.module.css";

export function SkyScene() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const fallback = useRef<SVGSVGElement>(null);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    if (paused) return;
    const element = canvas.current;
    const overlay = fallback.current;
    const stage = element?.parentElement?.parentElement;
    if (!element || !overlay || !stage) return;
    if (typeof IntersectionObserver === "undefined") return;
    const saveData = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
      ?.saveData;
    const abort = new AbortController();
    let stopWebGl: (() => void) | undefined;
    let stopFallback: (() => void) | undefined;
    let pointer: PointerEvent | undefined;
    let defer: number | undefined;
    const startFallback = () => {
      if (!stopFallback && !abort.signal.aborted && !element.dataset.ready)
        stopFallback = mountSkyFallback(stage, overlay, pointer);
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
      if (saveData) return;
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
        onClick={() => setPaused((current) => !current)}
      >
        {paused ? "Resume sky" : "Pause sky"}
      </button>
    </>
  );
}
