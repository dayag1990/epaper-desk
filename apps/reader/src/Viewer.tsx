import { useEffect, useLayoutEffect, useRef, useState } from "preact/hooks";
import { Gesture } from "./lib/gesture";
import { Sharp } from "./Sharp";
import { columnView, fitGeom, fitView, MAX_ZOOM, pan, pinch, reframe, scrolls, stepZoom, zoomAt, clampView, type Geom, type Pt, type View } from "./lib/view";
import { hitTest, levelForZoom, type Rect } from "./lib/zones";
import { storyKey } from "./lib/stories";
import type { PageInfo, Zone } from "./lib/types";

export interface Mark { page: number; rect: Rect }
interface Props {
  /** one page, or the two facing pages of a spread */
  pages: PageInfo[];
  zones(page: number): Zone[];
  /** a story found by search */
  marks: Mark[];
  /** the story whose panel is open: it alone is highlighted */
  open: string | null;
  phone: boolean;
  /** room taken by the bars that lie over the page (phone) */
  insets: { top: number; bottom: number };
  onSwipe(dir: 1 | -1): void;
  onZone(z: Zone, page: number): void;
  onEmpty(): void;
  /** the first picture of a page is on screen (or could not be had): other downloads may start */
  onShown(): void;
  onZoomed(zoomed: boolean): void;
}
const DOUBLE_MS = 400, DOUBLE_PX = 30, TAP_WAIT = 300;
const SHARP_FROM = 1600;
/** A reader who asked the phone to save data gets the sharp layer only on zooming in. */
const saveData = () => !!(navigator as { connection?: { saveData?: boolean } }).connection?.saveData;

export function Viewer(props: Props) {
  const { pages, zones, marks, open, phone, insets } = props;
  const n = pages.length;
  const key = pages.map((p) => p.id).join("+");
  const box = useRef<HTMLDivElement>(null);
  const aspect = pages.reduce((a, p) => a + p.image.w / p.image.h, 0);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const g: Geom = fitGeom(size.w || 400, size.h || 600, aspect, { mode: phone ? "width" : "contain", pad: phone ? 6 : 14, top: insets.top, bottom: insets.bottom });
  const gr = useRef(g); gr.current = g;
  const [raw, setRaw] = useState<View & { key: string }>({ s: 1, x: 0, y: 0, key: "" });
  // a view kept for other pages does not apply: a new page opens fitted, in the same frame
  const v = raw.key === key ? clampView(raw, g) : fitView(g);
  const vr = useRef(v); vr.current = v;
  const setV = (next: View) => { vr.current = next; setRaw({ ...next, key }); };
  const unset = () => setRaw({ s: 1, x: 0, y: 0, key: "" });
  const [noVector, setNoVector] = useState<string[]>([]); // pages whose PDF could not be drawn: pictures only
  const gesture = useRef(new Gesture());
  const taps = useRef({ last: { t: 0, x: 0, y: 0 }, timer: 0 });
  const cb = useRef(props); cb.current = props;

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
    if (!before || raw.key !== key) return;
    if (before.W === g.W && before.H === g.H && before.pw === g.pw) return;
    if (raw.s > 1) setV(reframe(raw, before, g)); else unset();
  }, [size.w, size.h, g.pw]);
  useEffect(() => { forgetTap(); gesture.current.reset(); unset(); return forgetTap; }, [key]);
  const zoomed = v.s > 1.01;
  useEffect(() => { cb.current.onZoomed(zoomed); }, [zoomed]);

  const dpr = typeof devicePixelRatio === "number" ? devicePixelRatio : 1;
  const pageW = g.pw / n; // one page at zoom 1

  const stagePt = (e: { clientX: number; clientY: number }): Pt => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  /** What is under a point of the stage: which page, and which story on it. */
  const under = (p: Pt) => {
    const view = vr.current, gm = gr.current;
    const sx = (p.x - view.x) / (gm.pw * view.s), fy = (p.y - view.y) / (gm.ph * view.s);
    if (sx < 0 || sx > 1 || fy < 0 || fy > 1) return null;
    const list = cb.current.pages, i = Math.min(list.length - 1, Math.floor(sx * list.length));
    const page = list[i]!, fx = sx * list.length - i;
    return { i, page, fx, fy, zone: hitTest(cb.current.zones(page.no), fx, fy) };
  };

  const tap = (p: Pt) => {
    const u = under(p);
    if (u?.zone) cb.current.onZone(u.zone, u.page.no); else cb.current.onEmpty();
  };
  const doubleTap = (p: Pt) => {
    cb.current.onEmpty(); // a slow double tap may have opened a story with its first touch
    const view = vr.current, gm = gr.current;
    if (view.s >= 4.5) return setV(fitView(gm));
    if (view.s >= 1.5) return setV(zoomAt(view, 5, p, gm));
    const u = under(p), count = cb.current.pages.length;
    const r = u?.zone?.rects.find((q) => u.fx >= q[0] && u.fx <= q[0] + q[2] && u.fy >= q[1] && u.fy <= q[1] + q[3]);
    setV(columnView(view, p, u && r ? [(u.i + r[0]) / count, r[1], r[2] / count, r[3]] : null, gm, count));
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
    if (end.kind === "swipe") { forgetTap(); cb.current.onSwipe(end.dir); return; }
    if (end.kind !== "tap") return;
    const t = taps.current, p = end.p, now = e.timeStamp;
    if (t.last.t && now - t.last.t < DOUBLE_MS && Math.hypot(p.x - t.last.x, p.y - t.last.y) < DOUBLE_PX) {
      forgetTap();
      doubleTap(p);
    } else {
      clearTimeout(t.timer);
      t.last = { t: now, x: p.x, y: p.y };
      // wait out a possible second tap before acting
      t.timer = window.setTimeout(() => tapRef.current(p), TAP_WAIT);
    }
  };
  const tapRef = useRef(tap); tapRef.current = tap;
  const cancel = (e: PointerEvent) => { forgetTap(); gesture.current.cancel(e.pointerId, vr.current); };

  // wheel and trackpad: scroll moves the page; ctrl/cmd + wheel (and a trackpad pinch) zooms at the pointer
  const wheel = (e: WheelEvent) => {
    e.preventDefault();
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? gr.current.H : 1;
    if (e.ctrlKey || e.metaKey) {
      const d = Math.max(-25, Math.min(25, e.deltaY * unit));
      setV(zoomAt(vr.current, vr.current.s * Math.exp(-d / 100), stagePt(e), gr.current));
    } else if (vr.current.s > 1 || scrolls(gr.current)) {
      const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX, dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
      setV(pan(vr.current, -dx * unit, -dy * unit, gr.current));
    }
  };
  const wheelRef = useRef(wheel); wheelRef.current = wheel;
  const setRef = useRef(setV); setRef.current = setV;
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

  const zoomBtn = (dir: 1 | -1) => { forgetTap(); setV(stepZoom(vr.current, dir, gr.current)); };
  const fit = () => { forgetTap(); setV(fitView(gr.current)); };
  const level = levelFor(pages[0]!, v.s, pageW, dpr, !noVector.includes(pages[0]!.id));

  return (
    <div class="viewer">
      <div class={"stage" + (v.s > 1 ? " zoomed" : "")} ref={box} data-testid="stage" data-zoom={v.s.toFixed(2)} data-level={level}
        onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={cancel}>
        {/* sized, not CSS-scaled: the browser then draws the picture from its source at the size shown */}
        <div class="sheet" style={{ left: v.x, top: v.y, width: g.pw * v.s, height: g.ph * v.s }}>
          {pages.map((p, i) => (
            <div class="leaf" key={i} style={{ left: `${(i / n) * 100}%`, width: `${100 / n}%` }}>
              <PageLayer page={p} vector={noVector.includes(p.id) ? null : p.vectorUrl} onNoVector={() => setNoVector((l) => [...l, p.id])} zones={zones(p.no)} marks={marks.filter((m) => m.page === p.no)} open={open} dpr={dpr} measured={size.w > 0}
                view={{ s: v.s, x: v.x + i * pageW * v.s, y: v.y }} geom={{ ...g, pw: pageW }} onShown={() => cb.current.onShown()} />
            </div>
          ))}
        </div>
      </div>
      {/* beside the stage, not inside it: a press here is never a touch on the page */}
      <div class="zoombtns" style={{ bottom: insets.bottom + 10 }}>
        <button class="fm-btn" aria-label="Zoom in" disabled={v.s >= MAX_ZOOM - 0.001} onClick={() => zoomBtn(1)}>+</button>
        <button class="fm-btn" aria-label="Zoom out" disabled={v.s <= 1} onClick={() => zoomBtn(-1)}>−</button>
        <button class="fm-btn fit" aria-label="Fit page" onClick={fit}>Fit</button>
      </div>
    </div>
  );
}

function levelFor(page: PageInfo, s: number, pageW: number, dpr: number, vector: boolean): number {
  const levels = Object.keys(page.images).map(Number);
  if (!levels.length) return 0;
  // with the sharp layer the largest picture is never needed: the type comes from the PDF
  const pictures = vector && page.vectorUrl ? levels.filter((l) => l <= SHARP_FROM) : levels;
  return levelForZoom(s, pageW, dpr, pictures.length ? pictures : levels);
}

interface LayerProps { page: PageInfo; vector: string | null; onNoVector(): void; zones: Zone[]; marks: Mark[]; open: string | null; view: View; geom: Geom; dpr: number; measured: boolean; onShown(): void }
/** One page of the sheet: a quick small picture, a larger one, the part in view drawn from the PDF, and the stories. */
function PageLayer({ page, vector, onNoVector, zones, marks, open, view, geom, dpr, measured, onShown }: LayerProps) {
  const [shown, setShown] = useState(""); // page id whose first picture is in
  const [hiLoaded, setHiLoaded] = useState("");
  const lowest = Math.min(...Object.keys(page.images).map(Number));
  const level = levelFor(page, view.s, geom.pw, dpr, !!vector);
  const hiUrl = page.images[level];
  const seen = () => { setShown(page.id); onShown(); };
  return (
    <>
      <img class="base" src={page.images[lowest]} alt={`Page ${page.no}`} draggable={false} onLoad={seen} onError={seen} />
      {level !== lowest && (
        <img class="hi" src={hiUrl} draggable={false} alt="" style={{ opacity: hiLoaded === hiUrl ? 1 : 0 }} onLoad={() => setHiLoaded(hiUrl!)} />
      )}
      {vector && <Sharp key={page.id} url={vector} view={view} geom={geom} dpr={dpr} on={measured && (view.s > 1 || (shown === page.id && !saveData()))} onFail={onNoVector} />}
      <div class="zones">
        {zones.map((z) => z.rects.map((r, i) => (
          <div key={z.id + i} class={"zone" + (open === storyKey(z) ? " hot" : "")} data-zone={z.id} data-story={storyKey(z)} style={rectStyle(r)} />
        )))}
        {marks.map((m, i) => <div key={"m" + i} class="mark" style={rectStyle(m.rect)} />)}
      </div>
    </>
  );
}
const rectStyle = (r: readonly number[]) => ({ left: `${r[0]! * 100}%`, top: `${r[1]! * 100}%`, width: `${r[2]! * 100}%`, height: `${r[3]! * 100}%` });
