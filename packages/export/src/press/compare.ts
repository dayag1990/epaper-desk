/** Print pages against screen pages: do they look the same (brightness only: the colours are meant to shift) and is every word in its place? */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { run } from "./gs.js";

async function grey(pdf: string, page: number, dpi: number, stem: string, cmykProfile?: string): Promise<{ w: number; h: number; data: Buffer }> {
  const r = await run("pdftoppm", [...(cmykProfile ? ["-defaultcmykprofile", cmykProfile] : []), "-gray", "-r", String(dpi), "-f", String(page), "-l", String(page), "-singlefile", pdf, stem]);
  if (r.code !== 0 || r.stderr.trim()) throw new Error(`pdftoppm: ${r.stderr.slice(0, 200)}`);
  const buf = await readFile(`${stem}.pgm`);
  const m = /^P5\s+(\d+)\s+(\d+)\s+255\s/.exec(buf.subarray(0, 64).toString("latin1"));
  if (!m) throw new Error("pdftoppm did not write a grey picture");
  return { w: Number(m[1]), h: Number(m[2]), data: buf.subarray(m[0].length) };
}

export interface VisualDiff { pass: boolean; mean: number; far_pct: number; limit: number }

/** Averages over blocks of about 3 mm, so a colour shift is allowed but anything missing, added or moved shows. */
export async function visualDiff(screen: string, print: string, page: number, picture: string, tmp: string, cmykProfile?: string): Promise<VisualDiff> {
  const DPI = 72, BLOCK = 8, LIMIT = 40;
  const a = await grey(screen, page, DPI, join(tmp, "a")), b = await grey(print, page, DPI, join(tmp, "b"), cmykProfile);
  if (Math.abs(a.w - b.w) > 1 || Math.abs(a.h - b.h) > 1) return { pass: false, mean: 255, far_pct: 100, limit: LIMIT };
  const w = Math.floor(Math.min(a.w, b.w) / BLOCK), h = Math.floor(Math.min(a.h, b.h) / BLOCK);
  const out = Buffer.alloc(w * h);
  let sum = 0, far = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let sa = 0, sb = 0;
    for (let j = 0; j < BLOCK; j++) for (let i = 0; i < BLOCK; i++) {
      sa += a.data[(y * BLOCK + j) * a.w + x * BLOCK + i]!;
      sb += b.data[(y * BLOCK + j) * b.w + x * BLOCK + i]!;
    }
    const d = Math.abs(sa - sb) / (BLOCK * BLOCK);
    sum += d; if (d > LIMIT) far++;
    out[y * w + x] = 255 - Math.min(255, Math.round(d * 4));
  }
  const sharp = (await import("sharp")).default;
  await sharp(out, { raw: { width: w, height: h, channels: 1 } }).resize({ width: w * 4, kernel: "nearest" }).png().toFile(picture);
  const mean = Math.round((sum / (w * h)) * 100) / 100, far_pct = Math.round((far / (w * h)) * 10000) / 100;
  return { pass: mean <= 8 && far_pct <= 0.5, mean, far_pct, limit: LIMIT };
}

export interface Word { text: string; x: number; y: number; x1: number; y1: number }
export async function wordPositions(pdf: string, page: number): Promise<Word[]> {
  const r = await run("pdftotext", ["-bbox", "-enc", "UTF-8", "-f", String(page), "-l", String(page), pdf, "-"]);
  if (r.code !== 0) throw new Error(`pdftotext: ${r.stderr.slice(0, 200)}`);
  return [...r.stdout.matchAll(/<word xMin="([\d.-]+)" yMin="([\d.-]+)" xMax="([\d.-]+)" yMax="([\d.-]+)">([^<]*)<\/word>/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), x1: Number(m[3]), y1: Number(m[4]), text: m[5]!.normalize("NFC") }));
}
/** Words of `a` with no twin (same text, within 0.5 pt) in `b`. */
export function samePlaces(a: readonly Word[], b: readonly Word[], tol = 0.5): { moved: number; examples: string[] } {
  const free = new Map<string, Word[]>();
  for (const w of b) free.set(w.text, [...(free.get(w.text) ?? []), w]);
  const examples: string[] = [];
  let moved = 0;
  for (const w of a) {
    const list = free.get(w.text) ?? [];
    const i = list.findIndex((o) => Math.abs(o.x - w.x) <= tol && Math.abs(o.y - w.y) <= tol);
    if (i >= 0) list.splice(i, 1); else { moved++; if (examples.length < 5) examples.push(w.text); }
  }
  return { moved, examples };
}

/**
 * Words that are in the file but cannot be seen on the printed page (painted over, or printed in nothing): where the
 * screen page shows contrast inside a word's box, the print page must show some too. Text extraction cannot catch this.
 */
export async function hiddenWords(screen: string, print: string, page: number, words: readonly Word[], tmp: string, cmykProfile?: string): Promise<string[]> {
  const DPI = 100, k = DPI / 72;
  const a = await grey(screen, page, DPI, join(tmp, "ha")), b = await grey(print, page, DPI, join(tmp, "hb"), cmykProfile);
  const contrast = (img: { w: number; h: number; data: Buffer }, w: Word) => {
    let min = 255, max = 0;
    for (let y = Math.max(0, Math.floor(w.y * k)); y < Math.min(img.h, Math.ceil(w.y1 * k)); y++)
      for (let x = Math.max(0, Math.floor(w.x * k)); x < Math.min(img.w, Math.ceil(w.x1 * k)); x++) { const v = img.data[y * img.w + x]!; if (v < min) min = v; if (v > max) max = v; }
    return max - min;
  };
  return words.filter((w) => contrast(a, w) > 90 && contrast(b, w) < 45).map((w) => w.text);
}
