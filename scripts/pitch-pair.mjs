#!/usr/bin/env node
// INTERNAL ONLY, never published: puts one page of ours beside one page of a private reference PDF at the same physical scale.
// One reference per picture, one picture per reference: two references give two separate PNGs, never one image holding both.
// The reference is scaled by its PAGE IMAGE BOX (the largest picture placed on that page), not by its MediaBox: some files sit
// inset on a larger sheet. Its box width is taken as the trim width (--width-mm, default 330: unconfirmed, see the docs).
// Nothing from a reference is written anywhere but the output PNG; the folder is created readable by its owner only.
//
// Usage: node scripts/pitch-pair.mjs --ours our.pdf [--ours-page N] --out <private folder> \
//          --ref <name>=<reference.pdf>:<page> [--ref <name>=<other.pdf>:<page>] [--width-mm 330] [--px-per-mm 6]
//        writes <out>/pitch-<name>.png for each --ref. --ours-page defaults to 1 for a one-page PDF, else 3.
// Needs pdftoppm / pdfinfo (poppler) and a built or installed workspace (pdf-lib from packages/export, sharp).
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { inflateSync } from "node:zlib";
import sharp from "sharp";

const { PDFDocument, PDFName, PDFArray, PDFRawStream, PDFDict } = createRequire(new URL("../packages/export/package.json", import.meta.url))("pdf-lib");

const args = process.argv.slice(2);
const all = (k) => args.flatMap((a, i) => (a === k && args[i + 1] ? [args[i + 1]] : []));
const one = (k, d) => all(k)[0] ?? d;
const die = (m) => { console.error(m); process.exit(2); };
const ours = one("--ours"), out = one("--out"), refs = all("--ref");
if (!ours || !out || !refs.length) die("Say --ours <our.pdf> --out <private folder> --ref <name>=<reference.pdf>:<page> (once per reference).");
const widthMm = Number(one("--width-mm", "330")), scale = Number(one("--px-per-mm", "6"));
const pages = (pdf) => Number(/^Pages:\s+(\d+)/m.exec(execFileSync("pdfinfo", [pdf]).toString())[1]);
const oursPage = Number(one("--ours-page", pages(ours) === 1 ? "1" : "3"));

/** Where the largest image of a page is placed, in page points (origin bottom left), and the page's crop box. */
async function imageBox(file, pageNo) {
  const doc = await PDFDocument.load(readFileSync(file), { updateMetadata: false, ignoreEncryption: true });
  const page = doc.getPage(pageNo - 1);
  const ctx = doc.context;
  const bytes = (s) => {
    if (!(s instanceof PDFRawStream)) return Buffer.from(s?.getUnencodedContents?.() ?? []);
    const f = s.dict.lookup(PDFName.of("Filter"));
    return f && String(f).includes("FlateDecode") ? inflateSync(Buffer.from(s.contents)) : Buffer.from(s.contents);
  };
  const contents = page.node.Contents();
  const streams = contents instanceof PDFArray ? contents.asArray().map((r) => ctx.lookup(r)) : [contents];
  const mul = (a, b) => [a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3], a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3], a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5]];
  let best = null;
  const walk = (code, resources, base, depth) => {
    const xobj = resources?.lookup(PDFName.of("XObject"));
    let ctm = base; const stack = []; const nums = []; let name = null;
    // strings and inline data cannot hold the operators we need: drop them before splitting
    for (const tok of code.toString("latin1").replace(/\((?:\\.|[^\\()])*\)/g, " ").replace(/\bBI\b[\s\S]*?\bEI\b/g, " ").split(/[\s\[\]]+/)) {
      if (!tok) continue;
      if (/^[-+]?(\d+\.?\d*|\.\d+)$/.test(tok)) nums.push(Number(tok));
      else if (tok.startsWith("/")) name = tok.slice(1);
      else {
        if (tok === "q") stack.push(ctm);
        else if (tok === "Q") ctm = stack.pop() ?? base;
        else if (tok === "cm" && nums.length >= 6) ctm = mul(nums.slice(-6), ctm);
        else if (tok === "Do" && name && xobj instanceof PDFDict) {
          const s = xobj.lookup(PDFName.of(name));
          const kind = String(s?.dict?.lookup(PDFName.of("Subtype")));
          if (kind === "/Image") {
            const xs = [0, ctm[0], ctm[2], ctm[0] + ctm[2]].map((v) => v + ctm[4]), ys = [0, ctm[1], ctm[3], ctm[1] + ctm[3]].map((v) => v + ctm[5]);
            const r = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
            if (!best || (r.x1 - r.x0) * (r.y1 - r.y0) > (best.x1 - best.x0) * (best.y1 - best.y0)) best = r;
          } else if (kind === "/Form" && depth < 4) {
            const m = s.dict.lookup(PDFName.of("Matrix"));
            const own = m ? m.asArray().map((n) => n.asNumber()) : [1, 0, 0, 1, 0, 0];
            walk(bytes(s), s.dict.lookup(PDFName.of("Resources")) ?? resources, mul(own, ctm), depth + 1);
          }
        }
        nums.length = 0;
      }
    }
  };
  walk(Buffer.concat(streams.flatMap((s) => [bytes(s), Buffer.from("\n")])), page.node.Resources(), [1, 0, 0, 1, 0, 0], 0);
  const crop = page.getCropBox();
  if (!best) throw new Error(`Page ${pageNo} of the reference places no picture: there is no image box to scale by.`);
  const area = ((best.x1 - best.x0) * (best.y1 - best.y0)) / (crop.width * crop.height);
  if (area < 0.4) throw new Error(`The largest picture on page ${pageNo} covers only ${Math.round(area * 100)} % of the sheet: not a page image.`);
  return { box: { x0: Math.max(best.x0, crop.x), x1: Math.min(best.x1, crop.x + crop.width), y0: Math.max(best.y0, crop.y), y1: Math.min(best.y1, crop.y + crop.height) }, crop };
}

const render = (dir, file, pageNo, dpi, tag) => {
  const base = join(dir, tag);
  execFileSync("pdftoppm", ["-f", String(pageNo), "-l", String(pageNo), "-r", dpi.toFixed(4), "-png", "-singlefile", file, base]);
  return `${base}.png`;
};

const tmp = mkdtempSync(join(tmpdir(), "pitch-"));
try {
  mkdirSync(resolve(out), { recursive: true, mode: 0o700 });
  chmodSync(resolve(out), 0o700);
  // our page: its PDF page IS the trim, so its own size in mm fixes the scale
  const info = execFileSync("pdfinfo", ["-f", String(oursPage), "-l", String(oursPage), ours]).toString();
  const [, wpt, hpt] = /Page\s+\d+\s+size:\s+([\d.]+) x ([\d.]+)/.exec(info);
  const ow = (Number(wpt) * 25.4) / 72, oh = (Number(hpt) * 25.4) / 72;
  const dpi = scale * 25.4;
  const mine = await sharp(render(tmp, ours, oursPage, dpi, "ours")).resize(Math.round(ow * scale), Math.round(oh * scale), { fit: "fill" }).png().toBuffer();
  for (const [n, spec] of refs.entries()) {
    const m = /^([a-z0-9-]+)=(.+):(\d+)$/i.exec(spec) ?? die(`A reference is <name>=<file.pdf>:<page>, not "${spec}".`);
    const [, name, file, pg] = m;
    const { box, crop } = await imageBox(file, Number(pg));
    const pxPerPt = (widthMm * scale) / (box.x1 - box.x0); // the image box is the page: its width is the trim width
    const full = render(tmp, file, Number(pg), pxPerPt * 72, `ref${n}`);
    const meta = await sharp(full).metadata();
    const left = Math.max(0, Math.round((box.x0 - crop.x) * pxPerPt)), top = Math.max(0, Math.round((crop.y + crop.height - box.y1) * pxPerPt));
    const w = Math.min(meta.width - left, Math.round(widthMm * scale)), h = Math.min(meta.height - top, Math.round((box.y1 - box.y0) * pxPerPt));
    const theirs = await sharp(full).extract({ left, top, width: w, height: h }).png().toBuffer();
    const gap = 12 * scale, head = 14 * scale, margin = 6 * scale;
    const W = margin * 2 + Math.round(ow * scale) + gap + w, H = head + Math.max(Math.round(oh * scale), h) + margin;
    const label = (x, text) => `<text x="${x}" y="${head * 0.66}" font-family="DejaVu Sans, sans-serif" font-size="${5 * scale}" fill="#111">${text}</text>`;
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${head}">${label(margin, `Ours (own content), ${ow.toFixed(0)} x ${oh.toFixed(0)} mm`)}${label(margin + Math.round(ow * scale) + gap, `Reference page, ${widthMm} x ${((h / w) * widthMm).toFixed(0)} mm at an assumed ${widthMm} mm width. Internal only.`)}</svg>`;
    const file_ = join(resolve(out), `pitch-${name}.png`);
    await sharp({ create: { width: W, height: H, channels: 3, background: "#8a8a8a" } })
      .composite([{ input: await sharp({ create: { width: W, height: head, channels: 3, background: "#e8e8e8" } }).composite([{ input: Buffer.from(svg), left: 0, top: 0 }]).png().toBuffer(), left: 0, top: 0 },
        { input: mine, left: margin, top: head }, { input: theirs, left: margin + Math.round(ow * scale) + gap, top: head }])
      .png().toFile(file_);
    chmodSync(file_, 0o600);
    console.log(`${file_}  ours ${ow.toFixed(1)} x ${oh.toFixed(1)} mm; reference image box ${(box.x1 - box.x0).toFixed(1)} x ${(box.y1 - box.y0).toFixed(1)} pt on a ${crop.width.toFixed(1)} x ${crop.height.toFixed(1)} pt sheet, shown ${widthMm} x ${((h / w) * widthMm).toFixed(1)} mm; ${scale} px/mm`);
  }
} finally {
  rmSync(tmp, { recursive: true, force: true });
}
