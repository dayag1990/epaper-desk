import { useEffect, useRef } from "preact/hooks";
import { covers, regionFor, visibleRect, type Region } from "./lib/region";
import { drawRegion } from "./lib/vector";
import type { Geom, View } from "./lib/view";

interface Props {
  url: string;
  view: View;
  geom: Geom;
  dpr: number;
  /** false while the first picture is still on its way: it comes first */
  on: boolean;
  onFail(): void;
}
/** Wait until the hand has stopped before drawing. */
const SETTLE = 150;

/** The sharp layer: the part of the page in view, drawn from the PDF at the screen's own pixels, laid over the picture.
 *  It sits inside the sheet in percentages, so it moves and grows with the page until it is drawn again. */
export function Sharp({ url, view, geom, dpr, on, onFail }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const drawn = useRef<Region | null>(null);
  const fail = useRef(onFail); fail.current = onFail;
  useEffect(() => {
    if (!on || !geom.W || !geom.H) return;
    const seen = visibleRect(view, geom);
    if (seen.w < 1 || seen.h < 1) return; // the facing page of a spread, moved right out of view
    if (drawn.current && covers(drawn.current, view, geom, dpr)) return;
    const stop = new AbortController();
    const t = setTimeout(async () => {
      const r = regionFor(view, geom, dpr);
      try {
        const c = await drawRegion(url, r, stop.signal);
        const el = box.current;
        if (stop.signal.aborted || !el) return;
        const pct = (a: number, b: number) => `${(a / b) * 100}%`;
        Object.assign(c.style, { left: pct(r.x, r.sheetW), top: pct(r.y, r.sheetH), width: pct(c.width / r.k, r.sheetW), height: pct(c.height / r.k, r.sheetH) });
        c.dataset.pageWidth = String(Math.round(r.sheetW * r.k)); // device px across the whole page
        free(el);
        el.append(c);
        drawn.current = r;
      } catch (e) {
        if (!stop.signal.aborted) { console.warn("sharp drawing failed", e); fail.current(); }
      }
    }, SETTLE);
    return () => { clearTimeout(t); stop.abort(); };
  }, [url, on, view.s, view.x, view.y, geom.W, geom.H, geom.pw, dpr]);
  useEffect(() => () => { if (box.current) free(box.current); }, []);
  return <div class="sharp" data-testid="sharp" ref={box} aria-hidden="true" />;
}
/** Phones hold on to canvas memory until the canvas is emptied. */
function free(el: HTMLElement) {
  for (const c of Array.from(el.querySelectorAll("canvas"))) { c.width = 0; c.height = 0; c.remove(); }
}
