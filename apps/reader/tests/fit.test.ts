import { describe, expect, it } from "vitest";
import { covers, regionFor } from "../src/lib/region";
import { columnView, fitGeom, fitView, pan, scrolls } from "../src/lib/view";

describe("how a page opens", () => {
  it("on a desk the whole page shows (fit height)", () => {
    const g = fitGeom(1440, 800, 0.66, { pad: 14 });
    expect(g.ph).toBeCloseTo(772, 5);
    expect(fitView(g).x).toBeCloseTo((1440 - g.pw) / 2, 5);
  });
  it("on a phone it fills the width, below the top bar", () => {
    const g = fitGeom(390, 844, 0.66, { mode: "width", pad: 6, top: 100, bottom: 90 });
    expect(g.pw).toBe(378);
    expect(fitView(g).y).toBeCloseTo(100 + (654 - g.ph) / 2, 5);
  });
  it("a page taller than the room starts at its head and can be moved until its foot clears the bottom bar", () => {
    const g = fitGeom(800, 400, 0.66, { mode: "width", top: 50, bottom: 60 });
    expect(scrolls(g)).toBe(true);
    expect(fitView(g).y).toBe(50);
    expect(pan(fitView(g), 0, -10_000, g).y).toBeCloseTo(400 - 60 - g.ph, 5);
  });
});

describe("double tap into a column", () => {
  const g = fitGeom(390, 700, 0.66, { mode: "width" });
  it("a narrow story fills the view", () => {
    const v = columnView(fitView(g), { x: 80, y: 300 }, [0.02, 0.5, 0.32, 0.3], g);
    expect(v.s * g.pw * 0.32).toBeCloseTo(390 * 0.96, 0);
    expect((195 - v.x) / (g.pw * v.s)).toBeCloseTo(0.18, 2);
  });
  it("a wide story gives about a third of the page around the finger", () => {
    const v = columnView(fitView(g), { x: 195, y: 300 }, [0, 0, 1, 0.5], g);
    expect(v.s).toBeCloseTo(2.88, 1);
    expect((195 - v.x) / (g.pw * v.s)).toBeCloseTo(0.5, 2);
  });
});

describe("what the sharp layer draws", () => {
  const g = fitGeom(400, 600, 0.66);
  it("the part in view at the screen's pixels, within what a phone can hold", () => {
    const r = regionFor({ s: 5, x: -800, y: -1000 }, g, 3);
    expect(r.w * r.h * r.k * r.k).toBeLessThanOrEqual(9_000_000 * 1.001);
    expect(r.x).toBeLessThanOrEqual(800);
    expect(r.x + r.w).toBeGreaterThanOrEqual(1200);
  });
  it("is good for a small move, not for a zoom", () => {
    const view = { s: 3, x: -300, y: -300 }, r = regionFor(view, g, 2);
    expect(covers(r, view, g, 2)).toBe(true);
    expect(covers(r, { ...view, s: 4 }, g, 2)).toBe(false);
    expect(covers(r, { s: 3, x: -700, y: -900 }, g, 2)).toBe(false);
  });
});
