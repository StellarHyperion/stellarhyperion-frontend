import { decorativePointerBlocked, watchModalOpening } from "./pointer-gate";

const svgNamespace = "http://www.w3.org/2000/svg";
const tearOutline =
  "M-.94-.12-.83-.3-.88-.43-.63-.49-.59-.71-.36-.66-.18-.88-.02-.74.13-.84.24-.71.48-.76.51-.56.77-.51.71-.33.9-.21.83.02 1 .14.76.3.79.48.58.54.48.72.23.69.11.86-.05.77-.28.9-.39.73-.6.72-.65.56-.81.55-.77.36-.97.28-.88.14Z";
const trailLimit = 12;

export function mountSkyFallback(
  stage: HTMLElement,
  overlay: SVGSVGElement,
  initial?: PointerEvent,
) {
  const preference = matchMedia("(prefers-reduced-motion: reduce)");
  const controller = new AbortController();
  const { signal } = controller;
  const trail = new Set<{ group: SVGGElement; animation: Animation }>();
  const live = createRip();
  let previous: { x: number; y: number } | null = null;
  overlay.dataset.skyFallback = "true";

  function createRip() {
    const group = document.createElementNS(svgNamespace, "g");
    const rip = document.createElementNS(svgNamespace, "g");
    for (const layer of ["lip", "edge"]) {
      const outline = document.createElementNS(svgNamespace, "path");
      outline.setAttribute("d", tearOutline);
      outline.dataset.layer = layer;
      rip.append(outline);
    }
    group.append(rip);
    return { group, rip };
  }

  function remove(tear: { group: SVGGElement; animation: Animation }) {
    trail.delete(tear);
    tear.animation.cancel();
    tear.group.remove();
  }

  function leave() {
    previous = null;
    live.group.remove();
  }

  function clear() {
    leave();
    for (const tear of trail) remove(tear);
  }

  function resize() {
    const bounds = stage.getBoundingClientRect();
    overlay.setAttribute("viewBox", `0 0 ${bounds.width} ${bounds.height}`);
  }

  function stamp(event: PointerEvent) {
    if (decorativePointerBlocked()) {
      leave();
      return;
    }
    const pinned = event.type === "pointerdown";
    if (document.hidden || (!pinned && event.pointerType === "touch" && !event.buttons)) return;
    const bounds = stage.getBoundingClientRect();
    const x = event.clientX - bounds.left;
    const y = event.clientY - bounds.top;
    if (!bounds.height || x < 0 || x > bounds.width || y < 0 || y > bounds.height) {
      leave();
      return;
    }
    const radius = bounds.height * 0.102;
    live.group.setAttribute("transform", `translate(${x} ${y}) scale(${radius})`);
    if (!live.group.parentNode) overlay.append(live.group);
    if (preference.matches) return;
    if (!pinned && previous && Math.hypot(previous.x - x, previous.y - y) < bounds.height * 0.05)
      return;
    previous = { x, y };
    const oldest = trail.values().next().value;
    if (trail.size === trailLimit && oldest) remove(oldest);
    const { group, rip } = createRip();
    const trailRadius = bounds.height * (pinned ? 0.17 : 0.093);
    group.setAttribute("transform", `translate(${x} ${y}) scale(${trailRadius})`);
    overlay.insertBefore(group, live.group);
    const animation = rip.animate(
      [
        { transform: "scale(0.2)" },
        { transform: "scale(1)", offset: 0.09, easing: "cubic-bezier(.2,.8,.2,1)" },
        { transform: "scale(0)" },
      ],
      pinned ? 4200 : 2800,
    );
    const tear = { group, animation };
    trail.add(tear);
    animation.onfinish = () => {
      remove(tear);
    };
  }

  resize();
  if (initial) stamp(initial);
  const observer = new ResizeObserver(resize);
  observer.observe(stage);
  const visibility = new IntersectionObserver(([entry]) => {
    if (entry && !entry.isIntersecting) clear();
  });
  visibility.observe(stage);
  stage.addEventListener("pointerenter", resize, { signal });
  stage.addEventListener("pointerenter", stamp, { passive: true, signal });
  stage.addEventListener("pointermove", stamp, { passive: true, signal });
  stage.addEventListener("pointerdown", stamp, { passive: true, signal });
  stage.addEventListener("pointerleave", leave, { signal });
  stage.addEventListener("pointercancel", clear, { signal });
  stage.addEventListener(
    "pointerup",
    (event) => {
      if (event.pointerType === "touch") leave();
    },
    { signal },
  );
  document.addEventListener("visibilitychange", clear, { signal });
  watchModalOpening(clear, signal);
  preference.addEventListener("change", clear, { signal });
  return () => {
    observer.disconnect();
    visibility.disconnect();
    controller.abort();
    clear();
    delete overlay.dataset.skyFallback;
  };
}
