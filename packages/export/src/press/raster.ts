/** Ghostscript renders of a finished print page: the real ink on each pixel, and black type checked plate by plate. */
import { open, rm } from "node:fs/promises";
import { gs } from "./gs.js";

/** Walks a PAM (CMYK, 8 bit) file as written by Ghostscript's pamcmyk32 device. */
export async function scanPam(file: string, visit: (c: number, m: number, y: number, k: number) => void): Promise<{ w: number; h: number }> {
  const fh = await open(file, "r");
  try {
    const head = Buffer.alloc(512);
    await fh.read(head, 0, 512, 0);
    const text = head.toString("latin1");
    const end = text.indexOf("ENDHDR\n");
    if (!text.startsWith("P7") || end < 0 || !/DEPTH 4/.test(text)) throw new Error("Ghostscript did not write a CMYK raster.");
    const w = Number(/WIDTH (\d+)/.exec(text)![1]), h = Number(/HEIGHT (\d+)/.exec(text)![1]);
    const buf = Buffer.alloc(4 * 262144);
    let pos = end + 7, left = w * h * 4;
    while (left > 0) {
      const { bytesRead } = await fh.read(buf, 0, Math.min(buf.length, left), pos);
      if (!bytesRead || bytesRead % 4) throw new Error("The CMYK raster from Ghostscript is cut short.");
      for (let i = 0; i < bytesRead; i += 4) visit(buf[i]!, buf[i + 1]!, buf[i + 2]!, buf[i + 3]!);
      pos += bytesRead; left -= bytesRead;
    }
    return { w, h };
  } finally {
    await fh.close();
  }
}

const render = async (pdf: string, page: number, dpi: number, out: string, extra: string[]) => {
  const r = await gs(["-q", "-sDEVICE=pamcmyk32", `-r${dpi}`, "-dUseTrimBox", `-dFirstPage=${page}`, `-dLastPage=${page}`, ...extra, "-o", out, pdf]);
  if (r.code !== 0) throw new Error(`Ghostscript could not render the page: ${(r.stderr || r.stdout).slice(0, 300)}`);
};

/** Largest total ink (C+M+Y+K, in %) on any pixel of the trimmed page. */
export async function maxInk(pdf: string, page: number, dpi: number, tmp: string): Promise<number> {
  const out = `${tmp}.ink.pam`;
  await render(pdf, page, dpi, out, []);
  let max = 0;
  await scanPam(out, (c, m, y, k) => { const s = c + m + y + k; if (s > max) max = s; });
  await rm(out, { force: true });
  return Math.round((max / 255) * 1000) / 10;
}

/**
 * Text only (photos and line art left out): pixels of black type that carry colour under the black plate,
 * and pixels of pure black-plate type. Anti-aliasing is off, so every pixel is one paint.
 */
export async function blackTypePlates(pdf: string, page: number, dpi: number, tmp: string): Promise<{ dirty: number; clean: number }> {
  const out = `${tmp}.text.pam`;
  await render(pdf, page, dpi, out, ["-dFILTERIMAGE", "-dFILTERVECTOR"]);
  let dirty = 0, clean = 0;
  await scanPam(out, (c, m, y, k) => {
    if (k < 242) return;
    const cmy = c + m + y;
    if (cmy === 0) clean++;
    else if (cmy > 38) dirty++;
  });
  await rm(out, { force: true });
  return { dirty, clean };
}
