let cached: CanvasRenderingContext2D | null | undefined;

function measurer(): CanvasRenderingContext2D | null {
  if (cached !== undefined) return cached;
  try {
    cached = document.createElement("canvas").getContext("2d");
  } catch {
    cached = null;
  }
  return cached;
}

/** Width of `text` in the given CSS font, measured by the browser. 0 when no canvas exists (SSR, tests). */
export function measureLabel(text: string, font: string): number {
  const context = measurer();
  if (!context) return 0;
  context.font = font;
  return context.measureText(text).width;
}

/**
 * Cut `text` to fit `maxWidth` pixels with a trailing ellipsis, using the
 * browser's own metrics instead of a per-character estimate. Without a canvas
 * it falls back to a 24-character cut so server renders still produce text.
 */
export function ellipsizeLabel(
  text: string,
  maxWidth: number,
  font: string,
  cache?: Map<string, string>,
): string {
  const key = `${font}\u0000${maxWidth}\u0000${text}`;
  const hit = cache?.get(key);
  if (hit !== undefined) return hit;
  const context = measurer();
  let fitted = text;
  if (!context) {
    fitted = text.length > 24 ? `${text.slice(0, 23).trimEnd()}…` : text;
  } else {
    context.font = font;
    if (context.measureText(text).width > maxWidth) {
      let low = 0;
      let high = text.length;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        if (context.measureText(`${text.slice(0, mid)}…`).width <= maxWidth) low = mid;
        else high = mid - 1;
      }
      fitted = `${text.slice(0, low).trimEnd()}…`;
    }
  }
  cache?.set(key, fitted);
  return fitted;
}
