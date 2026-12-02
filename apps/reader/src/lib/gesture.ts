/* Tells a deliberate tap from a drag, a pinch or a swipe. No DOM. */
import type { Pt, View } from "./view";

export type Move =
  | { kind: "none" }
  | { kind: "pan"; dx: number; dy: number }
  | { kind: "pinch"; base: View; m0: Pt; d0: number; m: Pt; d: number };
export type End = { kind: "none" } | { kind: "tap"; p: Pt } | { kind: "swipe"; dir: 1 | -1 };

export const TAP_MS = 500;
const slop = (type: string) => (type === "mouse" ? 4 : 10);
const mid = (a: Pt, b: Pt): Pt => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

export class Gesture {
  private pts = new Map<number, Pt>();
  private start: Pt = { x: 0, y: 0 };
  private t0 = 0;
  private slop = 10;
  /** once true, nothing in this touch sequence can be a tap */
  private dragged = false;
  private multi = false;
  private last: Pt = { x: 0, y: 0 };
  private two: { base: View; m0: Pt; d0: number } | null = null;

  get active() { return this.pts.size; }
  get isDrag() { return this.dragged || this.multi; }

  private rebase(view: View) {
    const [a, b] = [...this.pts.values()];
    if (a && b) this.two = { base: view, m0: mid(a, b), d0: dist(a, b) };
    else { this.two = null; if (a) this.last = a; }
  }

  down(id: number, p: Pt, t: number, type: string, view: View) {
    if (this.pts.size === 0) { this.start = p; this.t0 = t; this.slop = slop(type); this.dragged = false; this.multi = false; }
    this.pts.set(id, p);
    if (this.pts.size > 1) this.multi = true;
    this.rebase(view);
  }

  move(id: number, p: Pt): Move {
    if (!this.pts.has(id)) return { kind: "none" };
    this.pts.set(id, p);
    if (this.two) {
      const [a, b] = [...this.pts.values()];
      return { kind: "pinch", ...this.two, m: mid(a!, b!), d: dist(a!, b!) };
    }
    if (!this.dragged && !this.multi && dist(p, this.start) < this.slop) return { kind: "none" };
    this.dragged = true;
    const dx = p.x - this.last.x, dy = p.y - this.last.y;
    this.last = p;
    return { kind: "pan", dx, dy };
  }

  up(id: number, p: Pt, t: number, view: View): End {
    if (!this.pts.delete(id)) return { kind: "none" };
    if (this.pts.size) { this.rebase(view); return { kind: "none" }; }
    this.two = null;
    if (this.multi) return { kind: "none" };
    const dx = p.x - this.start.x, dy = p.y - this.start.y;
    if (!this.dragged && Math.hypot(dx, dy) < this.slop) return t - this.t0 < TAP_MS ? { kind: "tap", p } : { kind: "none" };
    if (view.s <= 1.01 && Math.abs(dx) > 50 && Math.abs(dx) > 1.5 * Math.abs(dy)) return { kind: "swipe", dir: dx < 0 ? 1 : -1 };
    return { kind: "none" };
  }

  /** The browser took the pointer away: whatever it was, it was not a tap. */
  cancel(id: number, view: View) {
    if (!this.pts.delete(id)) return;
    this.multi = true;
    this.rebase(view);
  }
  reset() { this.pts.clear(); this.two = null; }
}
