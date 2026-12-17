"use client";

import { useEffect, useRef } from "react";
import { mountSkyFallback } from "./sky-fallback";
import styles from "./SkyScene.module.css";

export function SkyScene() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const fallback = useRef<SVGSVGElement>(null);

  useEffect(() => {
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
  }, []);

  return (
    <div className={styles.scene} aria-hidden="true" inert>
      <canvas ref={canvas} className={styles.canvas} aria-hidden="true" />
      <svg ref={fallback} className={styles.fallback} aria-hidden="true" focusable="false" />
    </div>
  );
}
