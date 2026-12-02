/**
 * Reads a finished print PDF object by object: every colour used to paint, every text run, photo, line and font.
 * The preflight rules are judged from this (and from Ghostscript renders), never from what the maker meant to write.
 */
import { PDFArray, PDFDict, PDFDocument, PDFRef } from "pdf-lib";
import { N, arrayNums, dictOf, lookup, nameOf, numOf, pageContent, streamText } from "./pdfutil.js";
import { IDENTITY, mul, parseContent, type Matrix, type Op } from "./stream.js";

export interface FontInfo { name: string; type: string; embedded: boolean; subset: boolean }
export interface ImageUse { ref?: string; w_px: number; h_px: number; w_pt: number; h_pt: number; ppi: number; space: string }
export interface PageAnalysis {
  fonts: FontInfo[];
  images: ImageUse[];
  /** Colour spaces that PDF/X print output must not contain (RGB, Lab, spot...). */
  badColour: string[];
  /** Paints with dark grey built from all four inks. */
  fourColourBlack: number;
  /** 100% black paints, and how many of them do not overprint. */
  blackPaints: number;
  blackNoOverprint: number;
  glyphs: number;
  /** The most used text size (pt on paper) = body text, and how much of it is 100% black with overprint. */
  body: { size_pt: number; glyphs: number; black: number } | null;
  /** Thinnest line or rule found (pt), and the lines below the limit. */
  thinnest_pt: number | null;
  hairlines: number;
  transparency: string[];
}

type Colour = { kind: "cmyk"; v: [number, number, number, number] } | { kind: "spot"; name: string } | { kind: "other"; space: string };
interface GState {
  ctm: Matrix;
  fillSpace: string; strokeSpace: string;
  fill: Colour; stroke: Colour;
  lw: number;
  OP: boolean; op: boolean; OPM: number;
  font: string; size: number; tr: number; leading: number;
}
const BLACK: Colour = { kind: "cmyk", v: [0, 0, 0, 1] };
const initial = (): GState => ({ ctm: IDENTITY, fillSpace: "DeviceGray", strokeSpace: "DeviceGray", fill: BLACK, stroke: BLACK, lw: 1, OP: false, op: false, OPM: 0, font: "", size: 0, tr: 0, leading: 0 });

export const isPureBlack = (c: Colour) => c.kind === "cmyk" && c.v[0] < 0.002 && c.v[1] < 0.002 && c.v[2] < 0.002 && c.v[3] > 0.995;
/** Dark grey made of four inks: C, M and Y all present and roughly balanced, on top of black. */
export const isFourColourBlack = (c: Colour) => {
  if (c.kind !== "cmyk") return false;
  const [cy, m, y, k] = c.v;
  return Math.min(cy, m, y) > 0.2 && Math.max(cy, m, y) - Math.min(cy, m, y) < 0.3 && k > 0.2;
};

const matrixOf = (a: string[]): Matrix => a.map(Number) as Matrix;
const point = (m: Matrix, x: number, y: number): [number, number] => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];
const scaleOf = (m: Matrix) => Math.sqrt(Math.abs(m[0] * m[3] - m[1] * m[2]));

/** Describe a colour space: "DeviceCMYK", "DeviceGray", "Separation:All", "DeviceRGB", "ICCBased(3)" ... */
function spaceName(doc: PDFDocument, cs: unknown, res?: PDFDict): string {
  const direct = nameOf(cs);
  if (direct) {
    if (/^(Device(RGB|CMYK|Gray)|Pattern|RGB|CMYK|G)$/.test(direct)) return direct === "RGB" ? "DeviceRGB" : direct === "CMYK" ? "DeviceCMYK" : direct === "G" ? "DeviceGray" : direct;
    const table = res && dictOf(doc, res.get(N("ColorSpace")));
    const found = table?.get(N(direct));
    return found ? spaceName(doc, found, res) : direct;
  }
  const v = lookup(doc, cs);
  if (!(v instanceof PDFArray)) return "unknown";
  const head = nameOf(v.get(0)) ?? "unknown";
  if (head === "ICCBased") return `ICCBased(${numOf(dictOf(doc, v.get(1))?.get(N("N"))) ?? "?"})`;
  if (head === "Separation") return `Separation:${nameOf(v.get(1))}`;
  if (head === "Indexed" || head === "I") return spaceName(doc, v.get(1), res);
  return head;
}
const allowedSpace = (s: string) => s === "DeviceCMYK" || s === "DeviceGray" || s === "Separation:All" || s === "Pattern";

function colourFrom(space: string, v: number[]): Colour {
  if (space === "DeviceCMYK" && v.length >= 4) return { kind: "cmyk", v: [v[0]!, v[1]!, v[2]!, v[3]!] };
  if (space === "DeviceGray") return { kind: "cmyk", v: [0, 0, 0, 1 - (v[0] ?? 0)] };
  if (space.startsWith("Separation:")) return { kind: "spot", name: space.slice(11) };
  return { kind: "other", space };
}

function fontInfo(doc: PDFDocument, font: PDFDict): FontInfo {
  const type = nameOf(font.get(N("Subtype"))) ?? "?";
  if (type === "Type3") {
    // glyphs are drawn inside the file itself, so it is embedded, and only the glyphs used are there
    const own = dictOf(doc, font.get(N("FontDescriptor")));
    return { name: nameOf(own && lookup(doc, own.get(N("FontName")))) ?? "Type 3 font", type, embedded: true, subset: true };
  }
  const name = nameOf(lookup(doc, font.get(N("BaseFont")))) ?? "?";
  const desc = type === "Type0" ? lookup(doc, font.get(N("DescendantFonts"))) : undefined;
  const real = desc instanceof PDFArray ? dictOf(doc, desc.get(0))! : font;
  const fd = dictOf(doc, real.get(N("FontDescriptor")));
  const embedded = !!fd && ["FontFile", "FontFile2", "FontFile3"].some((k) => fd.has(N(k)));
  const sub = type === "Type0" ? nameOf(real.get(N("Subtype"))) ?? type : type;
  return { name, type: sub, embedded, subset: /^[A-Z]{6}\+/.test(name) };
}

/** Bytes in a string operand, as glyph codes: two bytes per glyph for composite (Type0) fonts, else one. */
function glyphCount(token: string, composite: boolean): number {
  if (token.startsWith("[")) return parseContent(`${token.slice(1, -1)} x`).flatMap((o) => o.args).filter((a) => a.startsWith("(") || a.startsWith("<")).reduce((n, a) => n + glyphCount(a, composite), 0);
  let bytes = 0;
  if (token.startsWith("<")) bytes = Math.ceil(token.replace(/[^0-9a-fA-F]/g, "").length / 2);
  else if (token.startsWith("(")) bytes = token.slice(1, -1).replace(/\\([0-7]{1,3}|[\s\S])/g, "x").length;
  return Math.ceil(bytes / (composite ? 2 : 1));
}

export function analyzePage(doc: PDFDocument, index: number, minLine_pt: number): PageAnalysis {
  const fonts = new Map<string, FontInfo>();
  const images: ImageUse[] = [];
  const bad = new Set<string>();
  const transparency = new Set<string>();
  const sizes = new Map<number, { glyphs: number; black: number }>();
  let fourColourBlack = 0, blackPaints = 0, blackNoOverprint = 0, glyphs = 0, hairlines = 0;
  let thinnest: number | null = null;
  const line = (pt: number) => {
    if (thinnest === null || pt < thinnest) thinnest = pt;
    if (pt < minLine_pt - 0.0005) hairlines++;
  };

  const space = (cs: string) => { if (!allowedSpace(cs)) bad.add(cs); };
  const paint = (c: Colour, over: boolean, opm: number) => {
    if (c.kind === "other") bad.add(c.space);
    if (c.kind === "spot" && c.name !== "All") bad.add(`spot colour ${c.name}`);
    if (isFourColourBlack(c)) fourColourBlack++;
    if (isPureBlack(c)) {
      blackPaints++;
      // DeviceGray black knocks out whatever OPM says; only DeviceCMYK black with OPM 1 overprints.
      if (!over || opm !== 1) blackNoOverprint++;
    }
  };

  const walk = (ops: Op[], res: PDFDict, start: GState, depth: number) => {
    let g: GState = { ...start };
    const stack: GState[] = [];
    let tm: Matrix = IDENTITY, tlm: Matrix = IDENTITY;
    let subpaths: { x0: number; y0: number; x1: number; y1: number; curved: boolean }[] = [];
    const add = (x: number, y: number, fresh: boolean) => {
      const [px, py] = point(g.ctm, x, y);
      let s = subpaths[subpaths.length - 1];
      if (fresh || !s) { s = { x0: px, y0: py, x1: px, y1: py, curved: false }; subpaths.push(s); }
      s.x0 = Math.min(s.x0, px); s.x1 = Math.max(s.x1, px); s.y0 = Math.min(s.y0, py); s.y1 = Math.max(s.y1, py);
      return s;
    };
    const fillPath = () => {
      paint(g.fill, g.op, g.OPM);
      for (const s of subpaths) {
        const w = s.x1 - s.x0, h = s.y1 - s.y0;
        if (!s.curved && Math.max(w, h) > 3 && Math.min(w, h) > 0.0001) line(Math.min(w, h));
      }
    };
    const strokePath = () => {
      paint(g.stroke, g.OP, g.OPM);
      line(g.lw * scaleOf(g.ctm));
    };
    const showText = (token: string) => {
      const f = fonts.get(g.font);
      const n = glyphCount(token, !!f && (f.type.startsWith("CID")));
      glyphs += n;
      if (g.tr === 3 || n === 0) return;
      const fills = g.tr === 0 || g.tr === 2 || g.tr === 4 || g.tr === 6;
      const colour = fills ? g.fill : g.stroke, over = fills ? g.op : g.OP;
      paint(colour, over, g.OPM);
      const trm = mul(tm, g.ctm);
      const size = Math.round(Math.abs(g.size) * Math.hypot(trm[2], trm[3]) * 10) / 10;
      const e = sizes.get(size) ?? { glyphs: 0, black: 0 };
      e.glyphs += n;
      if (isPureBlack(colour) && over && g.OPM === 1) e.black += n;
      sizes.set(size, e);
    };
    const nextLine = (tx: number, ty: number) => { tlm = mul([1, 0, 0, 1, tx, ty], tlm); tm = tlm; };
    const imageUse = (w: number, h: number, cs: string, ref?: string) => {
      const wp = Math.hypot(g.ctm[0], g.ctm[1]), hp = Math.hypot(g.ctm[2], g.ctm[3]);
      if (wp < 1 || hp < 1) return;
      images.push({ ...(ref ? { ref } : {}), w_px: w, h_px: h, w_pt: wp, h_pt: hp, ppi: Math.min((w * 72) / wp, (h * 72) / hp), space: cs });
    };

    for (const { op, args } of ops) {
      const n = () => args.map(Number);
      switch (op) {
        case "q": stack.push({ ...g }); break;
        case "Q": g = stack.pop() ?? g; break;
        case "cm": g.ctm = mul(matrixOf(args), g.ctm); break;
        case "w": g.lw = Number(args[0]); break;
        case "gs": {
          const table = dictOf(doc, res.get(N("ExtGState")));
          const d = table && dictOf(doc, table.get(N(args[0]!.slice(1))));
          if (!d) break;
          const bool = (k: string) => { const v = lookup(doc, d.get(N(k))); return v === undefined ? undefined : String(v) === "true"; };
          const OP = bool("OP"), opf = bool("op");
          if (OP !== undefined) { g.OP = OP; if (opf === undefined) g.op = OP; }
          if (opf !== undefined) g.op = opf;
          const opm = numOf(lookup(doc, d.get(N("OPM"))));
          if (opm !== undefined) g.OPM = opm;
          for (const k of ["ca", "CA"]) { const a = numOf(lookup(doc, d.get(N(k)))); if (a !== undefined && a < 1) transparency.add(`opacity ${a}`); }
          const sm = lookup(doc, d.get(N("SMask")));
          if (sm !== undefined && nameOf(sm) !== "None") transparency.add("soft mask");
          const bm = nameOf(lookup(doc, d.get(N("BM"))));
          if (bm && bm !== "Normal" && bm !== "Compatible") transparency.add(`blend mode ${bm}`);
          break;
        }
        case "g": space("DeviceGray"); g.fillSpace = "DeviceGray"; g.fill = colourFrom("DeviceGray", n()); break;
        case "G": space("DeviceGray"); g.strokeSpace = "DeviceGray"; g.stroke = colourFrom("DeviceGray", n()); break;
        case "k": g.fillSpace = "DeviceCMYK"; g.fill = colourFrom("DeviceCMYK", n()); break;
        case "K": g.strokeSpace = "DeviceCMYK"; g.stroke = colourFrom("DeviceCMYK", n()); break;
        case "rg": g.fillSpace = "DeviceRGB"; g.fill = { kind: "other", space: "DeviceRGB" }; bad.add("DeviceRGB"); break;
        case "RG": g.strokeSpace = "DeviceRGB"; g.stroke = { kind: "other", space: "DeviceRGB" }; bad.add("DeviceRGB"); break;
        case "cs": g.fillSpace = spaceName(doc, N(args[0]!.slice(1)), res); space(g.fillSpace); g.fill = colourFrom(g.fillSpace, g.fillSpace === "DeviceCMYK" ? [0, 0, 0, 1] : g.fillSpace === "DeviceGray" ? [0] : []); break;
        case "CS": g.strokeSpace = spaceName(doc, N(args[0]!.slice(1)), res); space(g.strokeSpace); g.stroke = colourFrom(g.strokeSpace, g.strokeSpace === "DeviceCMYK" ? [0, 0, 0, 1] : g.strokeSpace === "DeviceGray" ? [0] : []); break;
        case "sc": case "scn": g.fill = colourFrom(g.fillSpace, args.filter((a) => !a.startsWith("/")).map(Number)); break;
        case "SC": case "SCN": g.stroke = colourFrom(g.strokeSpace, args.filter((a) => !a.startsWith("/")).map(Number)); break;
        case "sh": {
          const t = dictOf(doc, res.get(N("Shading")));
          const d = t && dictOf(doc, t.get(N(args[0]!.slice(1))));
          if (d) space(spaceName(doc, d.get(N("ColorSpace")), res));
          break;
        }
        case "m": add(n()[0]!, n()[1]!, true); break;
        case "l": add(n()[0]!, n()[1]!, false); break;
        case "c": case "v": case "y": { const v = n(); add(v[v.length - 2]!, v[v.length - 1]!, false).curved = true; break; }
        case "re": { const [x, y, w, h] = n() as [number, number, number, number]; add(x, y, true); add(x + w, y, false); add(x + w, y + h, false); add(x, y + h, false); break; }
        case "f": case "F": case "f*": fillPath(); subpaths = []; break;
        case "S": case "s": strokePath(); subpaths = []; break;
        case "B": case "B*": case "b": case "b*": paint(g.fill, g.op, g.OPM); strokePath(); subpaths = []; break;
        case "n": subpaths = []; break;
        case "BT": tm = IDENTITY; tlm = IDENTITY; break;
        case "Tf": {
          const table = dictOf(doc, res.get(N("Font")));
          const ref = table?.get(N(args[0]!.slice(1)));
          const d = ref ? dictOf(doc, ref) : undefined;
          g.font = String(ref ?? args[0]); g.size = Number(args[1]);
          if (d && !fonts.has(g.font)) fonts.set(g.font, fontInfo(doc, d));
          break;
        }
        case "Tr": g.tr = Number(args[0]); break;
        case "TL": g.leading = Number(args[0]); break;
        case "Tm": tm = matrixOf(args); tlm = tm; break;
        case "Td": nextLine(n()[0]!, n()[1]!); break;
        case "TD": g.leading = -n()[1]!; nextLine(n()[0]!, n()[1]!); break;
        case "T*": nextLine(0, -g.leading); break;
        case "Tj": case "TJ": showText(args[0]!); break;
        case "'": nextLine(0, -g.leading); showText(args[0]!); break;
        case '"': nextLine(0, -g.leading); showText(args[2]!); break;
        case "INLINE": {
          const dict = args[0]!;
          const num = (re: RegExp) => Number(re.exec(dict)?.[1] ?? 0);
          const mask = /\/(IM|ImageMask)\s+true/.test(dict);
          const cs = /\/(CS|ColorSpace)\s*\/(\w+)/.exec(dict)?.[2];
          const name = mask ? "mask" : cs ? spaceName(doc, N(cs), res) : "unknown";
          if (mask) paint(g.fill, g.op, g.OPM); else space(name);
          imageUse(num(/\/(?:W|Width)\s+(\d+)/), num(/\/(?:H|Height)\s+(\d+)/), name);
          break;
        }
        case "Do": {
          const table = dictOf(doc, res.get(N("XObject")));
          const ref = table?.get(N(args[0]!.slice(1)));
          const d = ref ? dictOf(doc, ref) : undefined;
          if (!d) break;
          if (d.has(N("SMask"))) transparency.add("image soft mask");
          if (nameOf(d.get(N("Subtype"))) === "Image") {
            const mask = String(lookup(doc, d.get(N("ImageMask")))) === "true";
            const cs = mask ? "mask" : spaceName(doc, d.get(N("ColorSpace")), res);
            if (mask) paint(g.fill, g.op, g.OPM); else space(cs);
            // a 1-bit stencil used to draw a glyph or shape is not a photo
            if (!mask) imageUse(numOf(lookup(doc, d.get(N("Width")))) ?? 0, numOf(lookup(doc, d.get(N("Height")))) ?? 0, cs, String(ref));
          } else {
            const group = dictOf(doc, d.get(N("Group")));
            if (group && nameOf(group.get(N("S"))) === "Transparency") transparency.add("transparency group");
            const m = arrayNums(doc, d.get(N("Matrix")));
            if (depth < 12 && ref instanceof PDFRef) walk(parseContent(streamText(doc, ref)), dictOf(doc, d.get(N("Resources"))) ?? res, { ...g, ctm: m ? mul(m as Matrix, g.ctm) : g.ctm }, depth + 1);
          }
          break;
        }
        default: break;
      }
    }
  };

  const page = doc.getPage(index);
  walk(parseContent(pageContent(doc, index)), page.node.Resources()!, initial(), 0);
  const group = dictOf(doc, page.node.get(N("Group")));
  if (group && nameOf(group.get(N("S"))) === "Transparency") transparency.add("page transparency group");
  const top = [...sizes.entries()].sort((a, b) => b[1].glyphs - a[1].glyphs)[0];
  return {
    fonts: [...fonts.values()], images, badColour: [...bad], fourColourBlack, blackPaints, blackNoOverprint, glyphs,
    body: top ? { size_pt: top[0], glyphs: top[1].glyphs, black: top[1].black } : null,
    thinnest_pt: thinnest, hairlines, transparency: [...transparency],
  };
}
