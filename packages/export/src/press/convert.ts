/**
 * Turns Chromium's RGB PDF into newsprint CMYK without redrawing it: only colour operators and picture data change, so
 * every glyph, position, font and line break is the one in the screen PDF.
 *  - black and grey text, rules and tints: the black plate only; 100% black overprints;
 *  - every other colour and every photo: through the newspaper ICC profile (Ghostscript);
 *  - photos above the profile's resolution are scaled down to it, never up.
 */
import { deflateSync, inflateSync } from "node:zlib";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef } from "pdf-lib";
import { analyzePage } from "./analyze.js";
import { cmykJpeg, cmykOf, toCmyk, type Raster } from "./engine.js";
import { N, dictOf, flateStream, lookup, nameOf, numOf, pageContent, streamText } from "./pdfutil.js";
import type { PrintProfile } from "./profile.js";
import { neutralCmyk, rewriteOps, rgbKey, usesTransparency, addOverprintStates, type RewriteReport } from "./rewrite.js";
import { parseContent, writeContent, type Op } from "./stream.js";

export interface ConvertReport extends RewriteReport { images: number }

interface Piece { ops: Op[]; resources?: PDFDict; save: (text: string) => void }

/** Every content stream of the document: pages, forms inside them and drawn (Type 3) glyphs. */
function pieces(doc: PDFDocument): Piece[] {
  const out: Piece[] = [];
  const done = new Set<string>();
  const replace = (ref: PDFRef, resources?: PDFDict, group = false) => (text: string) => {
    const dict = (doc.context.lookup(ref) as PDFRawStream).dict.clone(doc.context);
    // a transparency group with nothing see-through in it changes nothing on paper, and PDF/X-1a forbids it
    if (group && dict.has(N("Group")) && !usesTransparency(doc, resources)) dict.delete(N("Group"));
    doc.context.assign(ref, flateStream(doc, text, dict));
  };
  const visit = (resources: PDFDict | undefined) => {
    if (!resources) return;
    for (const [, ref] of dictOf(doc, resources.get(N("XObject")))?.entries() ?? []) {
      if (!(ref instanceof PDFRef) || done.has(ref.toString())) continue;
      const obj = doc.context.lookup(ref);
      if (!(obj instanceof PDFRawStream) || nameOf(obj.dict.get(N("Subtype"))) !== "Form") continue;
      done.add(ref.toString());
      const res = dictOf(doc, obj.dict.get(N("Resources")));
      out.push({ ops: parseContent(streamText(doc, ref)), resources: res, save: replace(ref, res, true) });
      visit(res);
    }
    for (const [, ref] of dictOf(doc, resources.get(N("Font")))?.entries() ?? []) {
      const font = dictOf(doc, ref);
      if (!font || nameOf(font.get(N("Subtype"))) !== "Type3" || done.has(String(ref))) continue;
      done.add(String(ref));
      const res = dictOf(doc, font.get(N("Resources")));
      for (const [, proc] of dictOf(doc, font.get(N("CharProcs")))?.entries() ?? []) {
        if (!(proc instanceof PDFRef) || done.has(proc.toString())) continue;
        done.add(proc.toString());
        const ops = parseContent(streamText(doc, proc));
        if (ops.some((o) => /^(rg|RG|g|G)$/.test(o.op))) out.push({ ops, resources: res, save: replace(proc) });
      }
      visit(res);
    }
  };
  doc.getPages().forEach((page, i) => {
    const res = page.node.Resources()!;
    out.push({ ops: parseContent(pageContent(doc, i)), resources: res, save: (text) => page.node.set(N("Contents"), doc.context.register(flateStream(doc, text))) });
    visit(res);
    if (page.node.has(N("Group")) && !usesTransparency(doc, res)) page.node.delete(PDFName.of("Group"));
  });
  return out;
}

async function convertVectors(doc: PDFDocument, p: PrintProfile, iccPath: string, tmp: string, report: ConvertReport) {
  const all = pieces(doc);
  const wanted = new Map<string, [number, number, number]>();
  for (const piece of all) for (const o of piece.ops) {
    if (o.op !== "rg" && o.op !== "RG") continue;
    const v = o.args.map(Number) as [number, number, number];
    if (!neutralCmyk(v[0], v[1], v[2], p)) wanted.set(rgbKey(v), v);
  }
  const keys = [...wanted.keys()];
  const converted = await cmykOf(keys.map((k) => wanted.get(k)!), iccPath, tmp);
  const table = new Map(keys.map((k, i) => [k, converted[i]!]));
  for (const piece of all) {
    const text = writeContent(rewriteOps(piece.ops, p, report, table, !!piece.resources));
    if (piece.resources) addOverprintStates(doc, piece.resources);
    piece.save(text);
  }
}

const channels = (doc: PDFDocument, cs: unknown): number | undefined => {
  const v = lookup(doc, cs);
  const n = nameOf(v);
  if (n === "DeviceRGB") return 3;
  if (n === "DeviceGray") return 1;
  if (v instanceof PDFArray && nameOf(v.get(0)) === "ICCBased") return numOf(dictOf(doc, v.get(1))?.get(N("N")));
  return undefined;
};

/**
 * PDF/X-1a has no soft masks. A see-through picture (a cut-out photo) gets a 1-bit stencil instead, which PDF 1.3
 * allows: what is outside the outline is simply not painted, so the text that wraps round it stays visible.
 * Half-transparent edge pixels become either fully painted or not at all.
 */
async function hardenMasks(doc: PDFDocument) {
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    if (!(obj instanceof PDFRawStream) || !obj.dict.has(N("SMask"))) continue;
    const soft = lookup(doc, obj.dict.get(N("SMask")));
    if (!(soft instanceof PDFRawStream)) continue;
    const s = soft.dict;
    const w = numOf(s.lookup(N("Width")))!, h = numOf(s.lookup(N("Height")))!;
    if (numOf(s.lookup(N("BitsPerComponent"))) !== 8 || nameOf(s.lookup(N("Filter"))) !== "FlateDecode" || s.has(N("DecodeParms")) || s.has(N("Decode")) || s.has(N("Matte"))) continue; // left as it is: the preflight fails it
    const alpha = inflateSync(soft.getContents());
    if (alpha.length !== w * h) continue;
    const row = Math.ceil(w / 8);
    const bits = Buffer.alloc(row * h); // 0 = paint, 1 = leave the paper
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (alpha[y * w + x]! < 128) bits[y * row + (x >> 3)]! |= 0x80 >> (x & 7);
    const data = deflateSync(bits);
    const mask = doc.context.register(PDFRawStream.of(doc.context.obj({ Type: "XObject", Subtype: "Image", Width: w, Height: h, ImageMask: true, BitsPerComponent: 1, Filter: "FlateDecode", Length: data.length }) as PDFDict, data));
    const dict = obj.dict.clone(doc.context);
    dict.delete(N("SMask"));
    dict.set(N("Mask"), mask);
    doc.context.assign(ref, PDFRawStream.of(dict, obj.getContents()));
  }
}

async function convertImages(doc: PDFDocument, p: PrintProfile, iccPath: string, tmp: string, report: ConvertReport) {
  const sharp = (await import("sharp")).default;
  // the largest size each picture is printed at, over every place it is used
  const printed = new Map<string, number>();
  doc.getPages().forEach((_, i) => {
    for (const u of analyzePage(doc, i, p.min_hairline_pt).images) if (u.ref) printed.set(u.ref, Math.min(printed.get(u.ref) ?? Infinity, u.ppi));
  });
  const jobs: { ref: PDFRef; dict: PDFDict; grey: boolean; raster: Raster & { data: Buffer } }[] = [];
  for (const [ref, obj] of doc.context.enumerateIndirectObjects()) {
    const ppi = printed.get(ref.toString());
    if (ppi === undefined || !(obj instanceof PDFRawStream)) continue;
    const d = obj.dict;
    const n = channels(doc, d.get(N("ColorSpace")));
    const w = numOf(d.lookup(N("Width")))!, h = numOf(d.lookup(N("Height")))!;
    // anything unusual (soft masks, other encodings) is left as it is, and the preflight judges it. A stencil mask stays with its picture.
    if ((n !== 3 && n !== 1) || d.has(N("SMask")) || d.has(N("Decode")) || d.has(N("DecodeParms")) || numOf(d.lookup(N("BitsPerComponent"))) !== 8) continue;
    const filter = nameOf(d.lookup(N("Filter")));
    let src;
    if (filter === "DCTDecode") src = sharp(obj.getContents(), { limitInputPixels: false });
    else if (filter === "FlateDecode") src = sharp(inflateSync(obj.getContents()), { raw: { width: w, height: h, channels: n as 1 | 3 }, limitInputPixels: false });
    else continue;
    const scale = ppi > p.image_ppi * 1.02 ? p.image_ppi / ppi : 1;
    if (scale < 1) src = src.resize({ width: Math.max(1, Math.ceil(w * scale)), height: Math.max(1, Math.ceil(h * scale)), fit: "fill", kernel: "lanczos3" });
    const out = await (n === 1 ? src.toColourspace("b-w") : src.toColourspace("srgb").removeAlpha()).raw().toBuffer({ resolveWithObject: true });
    jobs.push({ ref, dict: d, grey: n === 1, raster: { w: out.info.width, h: out.info.height, data: out.data } });
  }
  const colour = jobs.filter((j) => !j.grey);
  const cmyk = await toCmyk(colour.map((j) => j.raster), iccPath, tmp);
  const put = (j: (typeof jobs)[number], data: Buffer, space: "DeviceCMYK" | "DeviceGray") => {
    const d = j.dict.clone(doc.context);
    d.set(N("Width"), PDFNumber.of(j.raster.w));
    d.set(N("Height"), PDFNumber.of(j.raster.h));
    d.set(N("ColorSpace"), N(space));
    d.set(N("Filter"), N("DCTDecode"));
    d.set(N("Length"), PDFNumber.of(data.length));
    // the CMYK JPEG is stored the Adobe way (inverted); Decode turns it back
    if (space === "DeviceCMYK") d.set(N("Decode"), doc.context.obj([1, 0, 1, 0, 1, 0, 1, 0]));
    doc.context.assign(j.ref, PDFRawStream.of(d, data));
    report.images++;
  };
  for (const [i, j] of colour.entries()) put(j, await cmykJpeg(cmyk[i]!, 92), "DeviceCMYK");
  for (const j of jobs.filter((x) => x.grey)) put(j, await sharp(j.raster.data, { raw: { width: j.raster.w, height: j.raster.h, channels: 1 } }).toColourspace("b-w").jpeg({ quality: 92 }).toBuffer(), "DeviceGray");
}

export async function convertToPrint(pdf: Uint8Array, p: PrintProfile, iccPath: string, tmp: string): Promise<{ bytes: Buffer; report: ConvertReport }> {
  const doc = await PDFDocument.load(pdf, { updateMetadata: false });
  const report: ConvertReport = { black: 0, grey: 0, white: 0, colour: 0, images: 0 };
  await hardenMasks(doc);
  await convertImages(doc, p, iccPath, tmp, report);
  await convertVectors(doc, p, iccPath, tmp, report);
  return { bytes: Buffer.from(await doc.save({ useObjectStreams: false })), report };
}

/** One page of the converted edition as a file of its own. */
export async function onePage(pdf: Uint8Array, index: number): Promise<Buffer> {
  const src = await PDFDocument.load(pdf, { updateMetadata: false });
  const out = await PDFDocument.create({ updateMetadata: false });
  const [page] = await out.copyPages(src, [index]);
  out.addPage(page!);
  return Buffer.from(await out.save({ useObjectStreams: false }));
}
