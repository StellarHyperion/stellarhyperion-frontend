export interface VisualBox {
  readonly top: number;
  readonly left: number;
  readonly right: number;
}

const SAME_ROW_TOLERANCE = 4;

/**
 * Order visible controls the way a reader moves through them: top to bottom, then inline start to
 * inline end. In a right-to-left layout the inline start of a row is its right edge.
 */
export function sortInReadingOrder<T>(
  items: readonly T[],
  boxOf: (item: T) => VisualBox,
  direction: "ltr" | "rtl",
): T[] {
  return [...items].sort((first, second) => {
    const a = boxOf(first);
    const b = boxOf(second);
    if (Math.abs(a.top - b.top) > SAME_ROW_TOLERANCE) return a.top - b.top;
    return direction === "rtl" ? b.right - a.right : a.left - b.left;
  });
}
