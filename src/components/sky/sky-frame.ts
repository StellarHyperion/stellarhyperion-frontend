/**
 * Backing-store limits for the decorative sky canvas.
 *
 * The sky is painted into one canvas that is sized in CSS pixels by the layout. Its backing
 * store is capped here so a high device pixel ratio or a large hero cannot multiply the work
 * without bound. The cap is local to this canvas: text, controls and every other element keep
 * the browser's normal device-pixel rendering.
 */
export const SKY_MAX_PIXEL_RATIO = 1.5;
export const SKY_FRAME_PIXEL_BUDGET = 475_000;

export interface SkyFrameBufferSize {
  readonly width: number;
  readonly height: number;
  readonly ratio: number;
}

/**
 * Returns the canvas backing-store size for a CSS-sized surface.
 *
 * The ratio is the smallest of the per-canvas cap, the device pixel ratio and the ratio that
 * keeps the backing store inside the pixel budget. Floored dimensions keep the product inside
 * the budget even after rounding.
 */
export function skyFrameBufferSize(
  cssWidth: number,
  cssHeight: number,
  devicePixelRatio: number,
): SkyFrameBufferSize {
  if (!(cssWidth > 0) || !(cssHeight > 0)) return { width: 0, height: 0, ratio: 0 };
  const ratio = Math.min(
    SKY_MAX_PIXEL_RATIO,
    devicePixelRatio > 0 ? devicePixelRatio : 1,
    Math.sqrt(SKY_FRAME_PIXEL_BUDGET / (cssWidth * cssHeight)),
  );
  return {
    width: Math.max(1, Math.floor(cssWidth * ratio)),
    height: Math.max(1, Math.floor(cssHeight * ratio)),
    ratio,
  };
}
