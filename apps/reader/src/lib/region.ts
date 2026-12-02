/* Which part of the page to draw sharp, and at how many device pixels. No DOM. */
import type { Geom, View } from "./view";

/** x, y, w, h: the part of the page, in CSS px of the page as it is shown now (the "sheet", pw*s by ph*s). k: canvas px per CSS px. */
export interface Region { x: number; y: number; w: number; h: number; k: number; sheetW: number; sheetH: number }

/** Largest canvas drawn (iPhone Safari refuses much more than this). */
export const MAX_PIXELS = 9_000_000;
/** How far beyond the edges of the view to draw, so a short drag shows sharp paper at once. */
const MARGIN = 0.25;

export function visibleRect(v: View, g: Geom) {
  const sheetW = g.pw * v.s, sheetH = g.ph * v.s;
  const x = Math.max(0, -v.x), y = Math.max(0, -v.y);
  return { x, y, w: Math.max(0, Math.min(sheetW, g.W - v.x) - x), h: Math.max(0, Math.min(sheetH, g.H - v.y) - y), sheetW, sheetH };
}

export function regionFor(v: View, g: Geom, dpr: number, maxPixels = MAX_PIXELS): Region {
  const s = visibleRect(v, g);
  const grow = (m: number) => {
    const x = Math.max(0, s.x - g.W * m), y = Math.max(0, s.y - g.H * m);
    return { x, y, w: Math.min(s.sheetW, s.x + s.w + g.W * m) - x, h: Math.min(s.sheetH, s.y + s.h + g.H * m) - y };
  };
  const want = Math.min(Math.max(dpr, 1), 3);
  let r = grow(MARGIN);
  // first give up the margin, only then sharpness
  if (r.w * r.h * want * want > maxPixels) r = grow(0);
  const k = Math.min(want, Math.sqrt(maxPixels / Math.max(r.w * r.h, 1)));
  return { ...r, k, sheetW: s.sheetW, sheetH: s.sheetH };
}

/** Is what is drawn already still good: same zoom and sharpness, and everything in view is inside it? */
export function covers(drawn: Region, v: View, g: Geom, dpr: number): boolean {
  const s = visibleRect(v, g), now = regionFor(v, g, dpr);
  if (Math.abs(drawn.sheetW - s.sheetW) > 0.5 || drawn.k < now.k - 0.01) return false;
  return s.x >= drawn.x - 0.5 && s.y >= drawn.y - 0.5 && s.x + s.w <= drawn.x + drawn.w + 0.5 && s.y + s.h <= drawn.y + drawn.h + 0.5;
}
