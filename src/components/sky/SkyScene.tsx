"use client";

import { useEffect, useRef } from "react";
import styles from "./SkyScene.module.css";

export function SkyScene() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const fallback = useRef<SVGSVGElement>(null);

  useEffect(() => {
    const element = canvas.current;
    const overlay = fallback.current;
    const stage = element?.parentElement?.parentElement;
    if (!element || !overlay || !stage) return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection;
    if (connection?.saveData || typeof IntersectionObserver === "undefined") return;
    const abort = new AbortController();
    let stopWebGl: (() => void) | undefined;
    let stopFallback: (() => void) | undefined;
    let defer: number | undefined;
    const startFallback = () => {
      void import("./sky-fallback")
        .then(({ mountSkyFallback }) => {
          if (!abort.signal.aborted) stopFallback ??= mountSkyFallback(stage, overlay);
        })
        .catch(() => {
          overlay.replaceChildren();
        });
    };
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      defer = window.setTimeout(() => {
        void import("./sky-renderer")
          .then(async ({ mountSky }) => {
            if (abort.signal.aborted) return;
            stopWebGl = await mountSky(element, abort.signal, startFallback);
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
    <div className={styles.scene} aria-hidden="true">
      <canvas ref={canvas} className={styles.canvas} />
      <svg ref={fallback} className={styles.fallback} focusable="false" />
    </div>
  );
}
