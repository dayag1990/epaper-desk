/* Zoom and pan maths, no DOM. Screen units are CSS pixels inside the stage (the black area around the page). */
export const STEP = 1.25;
/** Eight button steps. */
export const MAX_ZOOM = STEP ** 8;

/** s: zoom (1 = the whole page fits). x, y: top-left of the page inside the stage. */
export interface View { s: number; x: number; y: number }
/** W, H: the stage. pw, ph: the page at zoom 1. */
export interface Geom { W: number; H: number; pw: number; ph: number }
export interface Pt { x: number; y: number }

export function fitGeom(W: number, H: number, aspect: number): Geom {
  const pw = Math.min(W, H * aspect);
  return { W, H, pw, ph: pw / aspect };
}
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const clampZoom = (s: number) => (s < 1.02 ? 1 : Math.min(s, MAX_ZOOM));

/** A page smaller than the view is centred; a larger one can be moved only until its edge meets the edge of the view. */
export function clampView(v: View, g: Geom): View {
  const s = clampZoom(v.s);
  const axis = (pos: number, size: number, room: number) => (size <= room + 0.5 ? (room - size) / 2 : clamp(pos, room - size, 0));
  return { s, x: axis(v.x, g.pw * s, g.W), y: axis(v.y, g.ph * s, g.H) };
}
export const fitView = (g: Geom): View => clampView({ s: 1, x: 0, y: 0 }, g);

/** Zoom so that the page point under (px, py) stays under it. Not clamped. */
function scaleAbout(v: View, s: number, p: Pt): View {
  const k = clampZoom(s) / v.s;
  return { s: v.s * k, x: p.x - (p.x - v.x) * k, y: p.y - (p.y - v.y) * k };
}
export const zoomAt = (v: View, s: number, p: Pt, g: Geom): View => clampView(scaleAbout(v, s, p), g);
/** One press of + (dir 1) or − (dir -1): 1.25 times, around the middle of the view. */
export const stepZoom = (v: View, dir: 1 | -1, g: Geom): View => zoomAt(v, v.s * STEP ** dir, { x: g.W / 2, y: g.H / 2 }, g);
export const pan = (v: View, dx: number, dy: number, g: Geom): View => clampView({ s: v.s, x: v.x + dx, y: v.y + dy }, g);
/** Two fingers: from midpoint m0, spread d0 (when the view was `base`) to midpoint m, spread d. */
export function pinch(base: View, m0: Pt, d0: number, m: Pt, d: number, g: Geom): View {
  const z = scaleAbout(base, base.s * (d / Math.max(d0, 1)), m0);
  return clampView({ s: z.s, x: z.x + m.x - m0.x, y: z.y + m.y - m0.y }, g);
}
/** The stage changed size (rotation, window resize): keep the same page point in the middle. */
export function reframe(v: View, from: Geom, to: Geom): View {
  if (v.s <= 1) return fitView(to);
  const fx = (from.W / 2 - v.x) / (from.pw * v.s), fy = (from.H / 2 - v.y) / (from.ph * v.s);
  return clampView({ s: v.s, x: to.W / 2 - fx * to.pw * v.s, y: to.H / 2 - fy * to.ph * v.s }, to);
}
