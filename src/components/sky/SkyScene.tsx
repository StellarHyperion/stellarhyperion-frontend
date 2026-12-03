"use client";

import { useEffect, useRef } from "react";
import styles from "./SkyScene.module.css";

export function SkyScene() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection;
    if (connection?.saveData || typeof IntersectionObserver === "undefined") return;
    const abort = new AbortController();
    let cleanup: (() => void) | undefined;
    let defer: number | undefined;
    const observer = new IntersectionObserver(([entry]) => {
      if (!entry?.isIntersecting) return;
      observer.disconnect();
      defer = window.setTimeout(() => {
        void import("./sky-renderer")
          .then(async ({ mountSky }) => {
            if (!abort.signal.aborted) cleanup = await mountSky(element, abort.signal);
          })
          .catch(() => {
            delete element.dataset.ready;
          });
      }, 350);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      window.clearTimeout(defer);
      abort.abort();
      cleanup?.();
    };
  }, []);

  return (
    <div className={styles.scene} aria-hidden="true">
      <canvas ref={canvas} className={styles.canvas} />
    </div>
  );
}
