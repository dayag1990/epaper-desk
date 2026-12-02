import { describe, expect, it } from "vitest";
import { Gesture } from "../src/lib/gesture";
import { clampView, fitGeom, fitView, MAX_ZOOM, pan, pinch, reframe, STEP, stepZoom, zoomAt, type Geom, type View } from "../src/lib/view";

const desk = fitGeom(1440, 780, 0.66); // a tall page in a wide window: narrower than the view until well past 250%
const phone = fitGeom(390, 600, 0.66);
const at = (v: View, g: Geom, x: number, y: number) => ({ fx: (x - v.x) / (g.pw * v.s), fy: (y - v.y) / (g.ph * v.s) });
const centred = (v: View, g: Geom) => expect(v.x).toBeCloseTo((g.W - g.pw * v.s) / 2, 6);

describe("the + and − buttons", () => {
  it("steps are 1.25 times", () => {
    expect(STEP).toBe(1.25);
    let v = fitView(desk);
    for (const want of [1.25, 1.5625, 1.953125]) { v = stepZoom(v, 1, desk); expect(v.s).toBeCloseTo(want, 6); }
    for (const want of [1.5625, 1.25, 1]) { v = stepZoom(v, -1, desk); expect(v.s).toBeCloseTo(want, 6); }
  });
  it("one + on a page narrower than the view leaves it centred (the old code left the left half black)", () => {
    const v = stepZoom(fitView(desk), 1, desk);
    expect(desk.pw * v.s).toBeLessThan(desk.W);
    centred(v, desk);
  });
  it("the middle of the view stays the same point of the page, all the way in and out", () => {
    for (const g of [desk, phone]) {
      let v = fitView(g);
      for (let i = 0; i < 8; i++) { v = stepZoom(v, 1, g); const c = at(v, g, g.W / 2, g.H / 2); expect(c.fx).toBeCloseTo(0.5, 6); expect(c.fy).toBeCloseTo(0.5, 6); }
      expect(v.s).toBeCloseTo(MAX_ZOOM, 6);
      for (let i = 0; i < 8; i++) v = stepZoom(v, -1, g);
      expect(v).toEqual(fitView(g));
    }
  });
  it("keeps an off-centre spot in the middle too", () => {
    const start = pan(zoomAt(fitView(phone), 3, { x: 195, y: 300 }, phone), 120, -150, phone);
    const before = at(start, phone, 195, 300);
    const after = at(stepZoom(start, 1, phone), phone, 195, 300);
    expect(after.fx).toBeCloseTo(before.fx, 6);
    expect(after.fy).toBeCloseTo(before.fy, 6);
  });
  it("never goes below the fitted page or above the maximum", () => {
    expect(stepZoom(fitView(phone), -1, phone).s).toBe(1);
    expect(zoomAt(fitView(phone), 100, { x: 0, y: 0 }, phone).s).toBe(MAX_ZOOM);
  });
});

describe("clamping", () => {
  it("a zoomed page cannot be dragged away: its edges stop at the edges of the view", () => {
    const z = zoomAt(fitView(phone), 3, { x: 195, y: 300 }, phone);
    expect(pan(z, 1e5, 1e5, phone)).toMatchObject({ x: 0, y: 0 });
    const far = pan(z, -1e5, -1e5, phone);
    expect(far.x).toBeCloseTo(phone.W - phone.pw * 3, 6);
    expect(far.y).toBeCloseTo(phone.H - phone.ph * 3, 6);
  });
  it("a page smaller than the view stays centred whatever is asked", () => {
    centred(clampView({ s: 1, x: 900, y: -50 }, desk), desk);
    centred(pan(stepZoom(fitView(desk), 1, desk), 500, 0, desk), desk);
  });
  it("a resize keeps the middle point in the middle", () => {
    const z = pan(zoomAt(fitView(phone), 4, { x: 195, y: 300 }, phone), 100, 100, phone);
    const wide = fitGeom(600, 390, 0.66);
    const a = at(z, phone, 195, 300), b = at(reframe(z, phone, wide), wide, 300, 195);
    expect(b.fx).toBeCloseTo(a.fx, 6);
    expect(b.fy).toBeCloseTo(a.fy, 6);
  });
});

describe("pinch", () => {
  it("zooms around the midpoint of the two fingers", () => {
    const base = zoomAt(fitView(phone), 2, { x: 195, y: 300 }, phone);
    const m = { x: 150, y: 250 };
    const v = pinch(base, m, 100, m, 180, phone);
    expect(v.s).toBeCloseTo(3.6, 6);
    const a = at(base, phone, m.x, m.y), b = at(v, phone, m.x, m.y);
    expect(b.fx).toBeCloseTo(a.fx, 6);
    expect(b.fy).toBeCloseTo(a.fy, 6);
  });
  it("moving both fingers carries the page with them", () => {
    const base = zoomAt(fitView(phone), 3, { x: 195, y: 300 }, phone);
    const v = pinch(base, { x: 195, y: 300 }, 100, { x: 215, y: 330 }, 100, phone);
    expect(v.x - base.x).toBeCloseTo(20, 6);
    expect(v.y - base.y).toBeCloseTo(30, 6);
  });
});

describe("a drag or a pinch is never a tap on a story", () => {
  const v1: View = { s: 1, x: 0, y: 0 }, v3: View = { s: 3, x: -300, y: -500 };
  const p = (x: number, y: number) => ({ x, y });
  it("a still, short press is a tap", () => {
    const g = new Gesture();
    g.down(1, p(100, 100), 0, "touch", v1);
    g.move(1, p(103, 102));
    expect(g.up(1, p(103, 102), 120, v1)).toMatchObject({ kind: "tap" });
  });
  it("a long press is not", () => {
    const g = new Gesture();
    g.down(1, p(100, 100), 0, "touch", v1);
    expect(g.up(1, p(100, 100), 900, v1)).toEqual({ kind: "none" });
  });
  it("a drag is not, even if it comes back to where it began", () => {
    const g = new Gesture();
    g.down(1, p(100, 100), 0, "mouse", v3);
    expect(g.move(1, p(160, 100))).toEqual({ kind: "pan", dx: 60, dy: 0 });
    expect(g.move(1, p(100, 100))).toEqual({ kind: "pan", dx: -60, dy: 0 });
    expect(g.up(1, p(100, 100), 200, v3)).toEqual({ kind: "none" });
  });
  it("a pinch is not, whichever finger lifts first, and does not turn the page", () => {
    for (const order of [[1, 2], [2, 1]]) {
      const g = new Gesture();
      g.down(1, p(100, 300), 0, "touch", v1);
      g.down(2, p(300, 300), 10, "touch", v1);
      expect(g.move(2, p(302, 300)).kind).toBe("pinch");
      expect(g.up(order[0]!, p(100, 300), 60, v1)).toEqual({ kind: "none" });
      expect(g.up(order[1]!, p(300, 300), 90, v1)).toEqual({ kind: "none" });
    }
  });
  it("two fingers that never move are not a tap", () => {
    const g = new Gesture();
    g.down(1, p(100, 300), 0, "touch", v1);
    g.down(2, p(200, 300), 1, "touch", v1);
    g.up(2, p(200, 300), 50, v1);
    expect(g.up(1, p(100, 300), 60, v1)).toEqual({ kind: "none" });
  });
  it("a pointer the browser cancels is not", () => {
    const g = new Gesture();
    g.down(1, p(100, 100), 0, "touch", v1);
    g.cancel(1, v1);
    expect(g.up(1, p(100, 100), 20, v1)).toEqual({ kind: "none" });
    g.down(2, p(100, 100), 100, "touch", v1);
    expect(g.up(2, p(100, 100), 150, v1).kind).toBe("tap");
  });
  it("a sideways swipe on the fitted page turns it; on a zoomed page it only moves it", () => {
    for (const [view, want] of [[v1, { kind: "swipe", dir: 1 }], [v3, { kind: "none" }]] as const) {
      const g = new Gesture();
      g.down(1, p(300, 300), 0, "touch", view);
      g.move(1, p(100, 310));
      expect(g.up(1, p(100, 310), 150, view)).toEqual(want);
    }
  });
});
