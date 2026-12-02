import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Gesture } from "./lib/gesture";
import { Sharp } from "./Sharp";
import { fitGeom, fitView, MAX_ZOOM, pan, pinch, reframe, stepZoom, zoomAt, clampView, type Geom, type Pt, type View } from "./lib/view";
import { hitTest, levelForZoom, type Rect } from "./lib/zones";
import type { PageInfo, Zone } from "./lib/types";

interface Props {
  page: PageInfo;
  zones: Zone[];
  marks: Rect[];
  showAll: boolean;
  /** the story whose panel is open: it alone is highlighted */
  open: string | null;
  onSwipe(dir: 1 | -1): void;
  onZone(z: Zone): void;
  onEmpty(): void;
  /** the first picture of this page is on screen (or could not be had): other downloads may start */
  onShown(): void;
}
const DOUBLE_MS = 400, DOUBLE_PX = 30, TAP_WAIT = 300;
const SHARP_FROM = 1600;
/** A reader who asked the phone to save data gets the sharp layer only on zooming in. */
const saveData = () => !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData;

export function Viewer({ page, zones, marks, showAll, open, onSwipe, onZone, onEmpty, onShown }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const aspect = page.image.w / page.image.h;
  const [size, setSize] = useState({ w: 0, h: 0 });
  const g: Geom = fitGeom(size.w || 400, size.h || 600, aspect);
  const gr = useRef(g); gr.current = g;
  const [raw, setRaw] = useState<View & { page: string }>({ s: 1, x: 0, y: 0, page: page.id });
  // a view kept for another page does not apply: a new page opens fitted, in the same frame
  const v = raw.page === page.id ? clampView(raw, g) : fitView(g);
  const vr = useRef(v); vr.current = v;
  const setV = (n: View) => { vr.current = n; setRaw({ ...n, page: page.id }); };
  const [hiLoaded, setHiLoaded] = useState<string>("");
  const [shown, setShown] = useState<string>(""); // page id whose first picture is in
  const [noVector, setNoVector] = useState<string>(""); // page id whose PDF could not be drawn: pictures only
  const gesture = useRef(new Gesture());
  const taps = useRef({ last: { t: 0, x: 0, y: 0 }, timer: 0 });

  const forgetTap = () => { clearTimeout(taps.current.timer); taps.current.last = { t: 0, x: 0, y: 0 }; };

  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    measure();
    return () => ro.disconnect();
  }, []);
  const prev = useRef<Geom | null>(null);
  useLayoutEffect(() => {
    const before = prev.current;
    prev.current = g;
    if (before && (before.W !== g.W || before.H !== g.H) && raw.page === page.id) setV(reframe(raw, before, g));
  }, [size.w, size.h]);
  useEffect(() => { forgetTap(); gesture.current.reset(); setRaw({ s: 1, x: 0, y: 0, page: page.id }); return forgetTap; }, [page.id]);

  const levels = Object.keys(page.images).map(Number);
  const dpr = typeof devicePixelRatio === "number" ? devicePixelRatio : 1;
  const lowest = Math.min(...levels);
  const vector = page.vectorUrl && noVector !== page.id ? page.vectorUrl : null;
  // with the sharp layer the largest picture is never needed: the type comes from the PDF
  const pictures = vector ? levels.filter((l) => l <= SHARP_FROM) : levels;
  const level = levels.length ? levelForZoom(v.s, g.pw, dpr, pictures.length ? pictures : levels) : 0;
  const seen = () => { setShown(page.id); onShown(); };
  const hiUrl = page.images[level];

  const stagePt = (e: { clientX: number; clientY: number }): Pt => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };

  const tap = (p: Pt) => {
    const view = vr.current, gm = gr.current;
    const fx = (p.x - view.x) / (gm.pw * view.s), fy = (p.y - view.y) / (gm.ph * view.s);
    const z = fx >= 0 && fx <= 1 && fy >= 0 && fy <= 1 ? hitTest(zones, fx, fy) : null;
    if (z) onZone(z); else onEmpty();
  };

  const down = (e: PointerEvent) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    try { box.current!.setPointerCapture(e.pointerId); } catch { /* the pointer is already gone */ }
    const p = stagePt(e), last = taps.current.last;
    // a second finger, or a second tap in the same place: the first tap is not to be acted on yet
    if (gesture.current.active > 0 || Math.hypot(p.x - last.x, p.y - last.y) < DOUBLE_PX) clearTimeout(taps.current.timer);
    gesture.current.down(e.pointerId, p, e.timeStamp, e.pointerType, vr.current);
  };
  const move = (e: PointerEvent) => {
    const m = gesture.current.move(e.pointerId, stagePt(e));
    if (m.kind === "none") return;
    forgetTap();
    if (m.kind === "pan") setV(pan(vr.current, m.dx, m.dy, gr.current));
    else setV(pinch(m.base, m.m0, m.d0, m.m, m.d, gr.current));
  };
  const up = (e: PointerEvent) => {
    const end = gesture.current.up(e.pointerId, stagePt(e), e.timeStamp, vr.current);
    if (end.kind === "swipe") { forgetTap(); onSwipe(end.dir); return; }
    if (end.kind !== "tap") return;
    const t = taps.current, p = end.p, now = e.timeStamp;
    if (t.last.t && now - t.last.t < DOUBLE_MS && Math.hypot(p.x - t.last.x, p.y - t.last.y) < DOUBLE_PX) {
      forgetTap();
      onEmpty(); // a slow double tap may have opened a story with its first touch
      const s = vr.current.s;
      setV(zoomAt(vr.current, s < 2 ? 2.5 : s < 4.5 ? 5 : 1, p, gr.current));
    } else {
      clearTimeout(t.timer);
      t.last = { t: now, x: p.x, y: p.y };
      // wait out a possible second tap before acting
      t.timer = window.setTimeout(() => tapRef.current(p), TAP_WAIT);
    }
  };
  const tapRef = useRef(tap); tapRef.current = tap;
  const cancel = (e: PointerEvent) => { forgetTap(); gesture.current.cancel(e.pointerId, vr.current); };

  // wheel and trackpad: scroll moves the zoomed page; ctrl/cmd + wheel (and a trackpad pinch) zooms at the pointer
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? gr.current.H : 1;
    if (e.ctrlKey || e.metaKey) {
      const d = Math.max(-25, Math.min(25, e.deltaY * unit));
      setV(zoomAt(vr.current, vr.current.s * Math.exp(-d / 100), stagePt(e), gr.current));
    } else if (vr.current.s > 1) {
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX, dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
      setV(pan(vr.current, -dx * unit, -dy * unit, gr.current));
    }
  };
  const wheelRef = useRef(wheel); wheelRef.current = wheel;
  useEffect(() => {
    const el = box.current!;
    const w = (e: WheelEvent) => wheelRef.current(e);
    // Safari on a Mac reports a trackpad pinch as "gesture" events; on a touch screen the pointer events already do it
    let base: View | null = null;
    const gs = (e: any) => { e.preventDefault(); base = gesture.current.active ? null : vr.current; };
    const gc = (e: any) => { e.preventDefault(); if (base && !gesture.current.active) setRef.current(zoomAt(base, base.s * e.scale, stagePt(e), gr.current)); };
    el.addEventListener("wheel", w, { passive: false });
    el.addEventListener("gesturestart", gs, { passive: false } as AddEventListenerOptions);
    el.addEventListener("gesturechange", gc, { passive: false } as AddEventListenerOptions);
    return () => { el.removeEventListener("wheel", w); el.removeEventListener("gesturestart", gs); el.removeEventListener("gesturechange", gc); };
  }, []);
  const setRef = useRef(setV); setRef.current = setV;

  const zoomBtn = (dir: 1 | -1) => { forgetTap(); setV(stepZoom(vr.current, dir, gr.current)); };
  const rectStyle = (r: readonly number[]) => ({ left: `${r[0] * 100}%`, top: `${r[1] * 100}%`, width: `${r[2] * 100}%`, height: `${r[3] * 100}%` });

  return (
    <div class="viewer">
      <div class={"stage" + (v.s > 1 ? " zoomed" : "")} ref={box} data-testid="stage" data-zoom={v.s.toFixed(2)} data-level={level}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}>
        {/* sized, not CSS-scaled: the browser then draws the picture from its source at the size shown */}
        <div class="sheet" style={{ left: v.x, top: v.y, width: g.pw * v.s, height: g.ph * v.s }}>
          <img class="base" src={page.images[lowest]} alt={`Page ${page.no}`} draggable={false} onLoad={seen} onError={seen} />
          {level !== lowest && (
            <img class="hi" src={hiUrl} draggable={false} alt="" style={{ opacity: hiLoaded === hiUrl ? 1 : 0 }}
              onLoad={() => setHiLoaded(hiUrl)} />
          )}
          {vector && (
            <Sharp key={page.id} url={vector} view={v} geom={g} dpr={dpr} on={size.w > 0 && (v.s > 1 || (shown === page.id && !saveData()))} onFail={() => setNoVector(page.id)} />
          )}
          <div class="zones">
            {zones.map((z) => z.rects.map((r, i) => (
              <div key={z.id + i} class={"zone" + (showAll ? " all" : "") + (open === z.id ? " hot" : "")}
                data-zone={z.id} style={rectStyle(r)} />
            )))}
            {marks.map((r, i) => <div key={"m" + i} class="mark" style={rectStyle(r)} />)}
          </div>
        </div>
      </div>
      {/* beside the stage, not inside it: a press here is never a touch on the page */}
      <div class="zoombtns">
        <button class="ep-btn" aria-label="Zoom in" disabled={v.s >= MAX_ZOOM - 0.001} onClick={() => zoomBtn(1)}>+</button>
        <button class="ep-btn" aria-label="Zoom out" disabled={v.s <= 1} onClick={() => zoomBtn(-1)}>−</button>
      </div>
    </div>
  );
}
