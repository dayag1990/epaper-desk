/* Draws a part of a page from its PDF, so type stays sharp at any zoom. The PDF engine is large, so it is only
 * fetched after the first picture of the page is on screen (or as soon as the reader zooms). */
import type { Region } from "./region";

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
const docs = new Map<string, Promise<Doc>>();
function open(url: string): Promise<Doc> {
  let d = docs.get(url);
  if (d) { docs.delete(url); docs.set(url, d); return d; }
  d = (async () => {
    const [lib, r] = await Promise.all([loadEngine(), fetch(url)]);
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    return lib.getDocument({ data: new Uint8Array(await r.arrayBuffer()), isEvalSupported: false }).promise;
  })();
  docs.set(url, d);
  d.catch(() => { if (docs.get(url) === d) docs.delete(url); });
  while (docs.size > KEEP) {
    const [old, p] = docs.entries().next().value as [string, Promise<Doc>];
    docs.delete(old);
    p.then((x) => x.destroy()).catch(() => undefined);
  }
  return d;
}

/** A new canvas with `region` of the one-page PDF drawn on it. `signal` stops a drawing nobody wants any more. */
export async function drawRegion(url: string, region: Region, signal: AbortSignal): Promise<HTMLCanvasElement> {
  const doc = await open(url);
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
