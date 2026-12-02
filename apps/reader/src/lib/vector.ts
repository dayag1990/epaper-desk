/* Draws a part of a page from its PDF, so type stays sharp at any zoom. The PDF engine is large, so it is only
 * fetched after the first picture of the page is on screen (or as soon as the reader zooms). */
import type { PageContent, Run } from "./article";
import type { Region } from "./region";
import type { Rect } from "./zones";

type Pdfjs = typeof import("pdfjs-dist");
type Doc = import("pdfjs-dist").PDFDocumentProxy;

let engine: Promise<Pdfjs> | null = null;
export function loadEngine(): Promise<Pdfjs> {
  engine ??= (async () => {
    // the "legacy" build also runs on older phones
    const [lib, Worker] = await Promise.all([
      import("pdfjs-dist/legacy/build/pdf.min.mjs") as unknown as Promise<Pdfjs>,
      import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker"),
    ]);
    lib.GlobalWorkerOptions.workerPort = new Worker.default();
    return lib;
  })();
  engine.catch(() => { engine = null; });
  return engine;
}

const KEEP = 3;
interface Held { doc: Promise<Doc>; busy: number }
const held = new Map<string, Held>(); // oldest first
function open(url: string): Held {
  let h = held.get(url);
  if (h) { held.delete(url); held.set(url, h); return h; }
  const doc = (async () => {
    const [lib, r] = await Promise.all([loadEngine(), fetch(url)]);
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return lib.getDocument({ data: new Uint8Array(await r.arrayBuffer()), isEvalSupported: false }).promise;
  })();
  const made: Held = { doc, busy: 0 };
  held.set(url, made);
  doc.catch(() => { if (held.get(url) === made) held.delete(url); });
  return made;
}
/** Work on the PDF of a page. A few stay in memory; one that is being worked on is never thrown away. */
async function using<T>(url: string, work: (doc: Doc) => Promise<T>): Promise<T> {
  const h = open(url);
  h.busy++;
  try { return await work(await h.doc); }
  finally {
    h.busy--;
    for (const [old, o] of held) {
      if (held.size <= KEEP) break;
      if (o.busy) continue;
      held.delete(old);
      o.doc.then((d) => d.destroy()).catch(() => undefined);
    }
  }
}

/** A new canvas with `region` of the one-page PDF drawn on it. `signal` stops a drawing nobody wants any more. */
export function drawRegion(url: string, region: Region, signal: AbortSignal): Promise<HTMLCanvasElement> {
  return using(url, (doc) => draw(doc, region, signal));
}
async function draw(doc: Doc, region: Region, signal: AbortSignal): Promise<HTMLCanvasElement> {
  const page = await doc.getPage(1);
  signal.throwIfAborted?.();
  if (signal.aborted) throw new DOMException("aborted", "AbortError");
  const base = page.getViewport({ scale: 1 });
  const scale = (region.sheetW * region.k) / base.width;
  const viewport = page.getViewport({ scale, offsetX: -region.x * region.k, offsetY: -region.y * region.k });
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(region.w * region.k));
  canvas.height = Math.max(1, Math.round(region.h * region.k));
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("no canvas");
  const task = page.render({ canvasContext: ctx, viewport });
  const stop = () => task.cancel();
  signal.addEventListener("abort", stop, { once: true });
  try { await task.promise; } finally { signal.removeEventListener("abort", stop); }
  return canvas;
}

const contents = new Map<string, Promise<PageContent>>();
/** The words and picture places of a page, read from its PDF (once per page). */
export function pageContent(url: string): Promise<PageContent> {
  let c = contents.get(url);
  if (!c) {
    c = read(url);
    contents.set(url, c);
    c.catch(() => contents.delete(url));
  }
  return c;
}
async function read(url: string): Promise<PageContent> {
  const lib = await loadEngine();
  return using(url, (doc) => words(lib, doc));
}
async function words(lib: Pdfjs, doc: Doc): Promise<PageContent> {
  const page = await doc.getPage(1);
  const view = page.getViewport({ scale: 1 });
  const text = await page.getTextContent();
  const runs: Run[] = [];
  for (const it of text.items as { str?: string; transform: number[]; width: number; height: number }[]) {
    if (it.str === undefined) continue;
    const m = lib.Util.transform(view.transform, it.transform) as number[];
    const size = Math.hypot(m[2]!, m[3]!);
    if (size > 0) runs.push({ x: m[4]!, y: m[5]!, w: it.width, size, text: it.str });
  }
  const ops = await page.getOperatorList();
  const pictures: Rect[] = [];
  const stack: number[][] = [];
  let ctm = [1, 0, 0, 1, 0, 0];
  const times = (m: number[]) => { ctm = lib.Util.transform(ctm, m) as number[]; };
  ops.fnArray.forEach((fn, i) => {
    const a = ops.argsArray[i] as any;
    if (fn === lib.OPS.save) stack.push(ctm);
    else if (fn === lib.OPS.restore) ctm = stack.pop() ?? ctm;
    else if (fn === lib.OPS.transform) times(a);
    else if (fn === lib.OPS.paintFormXObjectBegin) { stack.push(ctm); if (a?.[0]) times(Array.from(a[0] as ArrayLike<number>)); }
    else if (fn === lib.OPS.paintFormXObjectEnd) ctm = stack.pop() ?? ctm;
    else if (fn === lib.OPS.paintImageXObject) {
      const m = lib.Util.transform(view.transform, ctm) as number[];
      const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([x, y]) => [m[0]! * x! + m[2]! * y! + m[4]!, m[1]! * x! + m[3]! * y! + m[5]!]);
      const xs = pts.map((p) => p[0]!), ys = pts.map((p) => p[1]!);
      const x = Math.max(0, Math.min(...xs)), y = Math.max(0, Math.min(...ys));
      const w = Math.min(view.width, Math.max(...xs)) - x, h = Math.min(view.height, Math.max(...ys)) - y;
      if (w > 0 && h > 0) pictures.push([x / view.width, y / view.height, w / view.width, h / view.height]);
    }
  });
  return { w: view.width, h: view.height, runs, pictures };
}
