import { PDFDict, PDFDocument } from "pdf-lib";
import { N, dictOf, lookup, nameOf } from "./pdfutil.js";
import type { Op } from "./stream.js";

export interface BlackRule {
  /** Colours whose largest and smallest sRGB channel differ by no more than this are greys: they print in black ink only. */
  neutral_chroma: number;
  /** Greys at or below this lightness (0-1) print as 100% black. */
  full_black_lum: number;
}
export interface RewriteReport { black: number; grey: number; white: number; colour: number }

/** CMYK for a neutral sRGB colour (black plate only), or null for a real colour (left for the ICC conversion). */
export function neutralCmyk(r: number, g: number, b: number, rule: BlackRule): [number, number, number, number] | null {
  if (r >= 0.995 && g >= 0.995 && b >= 0.995) return [0, 0, 0, 0];
  if (Math.max(r, g, b) - Math.min(r, g, b) > rule.neutral_chroma) return null;
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return [0, 0, 0, lum <= rule.full_black_lum ? 1 : Math.round((1 - lum) * 10000) / 10000];
}

interface OpState { fill: boolean; stroke: boolean }
const gsName = (s: OpState) => `/EPop${s.fill ? 1 : 0}${s.stroke ? 1 : 0}`;

export const rgbKey = (v: readonly number[]) => v.map((x) => x.toFixed(4)).join(" ");

/**
 * Neutral RGB/grey colour operators become black-plate CMYK; other colours take their value from `table` (the ICC
 * conversion). 100% black overprints, everything else knocks out (when `overprint`: the stream has resources of its own).
 */
export function rewriteOps(ops: readonly Op[], rule: BlackRule, report: RewriteReport, table: ReadonlyMap<string, readonly number[]> = new Map(), overprint = true): Op[] {
  const out: Op[] = [];
  let st: OpState = { fill: false, stroke: false };
  const stack: OpState[] = [];
  const setOp = (next: OpState) => { st = next; if (overprint) out.push({ op: "gs", args: [gsName(st)] }); };
  for (const o of ops) {
    if (o.op === "q") stack.push({ ...st });
    if (o.op === "Q") st = stack.pop() ?? { fill: false, stroke: false };
    const isRgb = o.op === "rg" || o.op === "RG", isGray = o.op === "g" || o.op === "G";
    if (!isRgb && !isGray) { out.push(o); continue; }
    const v = o.args.map(Number);
    const cmyk = isRgb ? neutralCmyk(v[0]!, v[1]!, v[2]!, rule) : neutralCmyk(v[0]!, v[0]!, v[0]!, rule);
    const stroke = o.op === "RG" || o.op === "G";
    const full = !!cmyk && cmyk[3] === 1;
    const use = cmyk ?? table.get(rgbKey(v));
    if (!cmyk) report.colour++; else if (full) report.black++; else if (cmyk[3] === 0) report.white++; else report.grey++;
    if (!use) { out.push(o); } // no conversion for it: it stays RGB and the preflight fails the page
    else out.push({ op: stroke ? "K" : "k", args: use.map(String) });
    setOp(stroke ? { ...st, stroke: full } : { ...st, fill: full });
  }
  return out;
}

export function addOverprintStates(doc: PDFDocument, resources: PDFDict) {
  let eg = dictOf(doc, resources.get(N("ExtGState")));
  if (!eg) { eg = doc.context.obj({}) as PDFDict; resources.set(N("ExtGState"), eg); }
  for (const f of [false, true]) for (const s of [false, true]) {
    eg.set(N(`EPop${f ? 1 : 0}${s ? 1 : 0}`), doc.context.obj({ Type: "ExtGState", OP: s, op: f, OPM: 1 }));
  }
}

/** Does any ExtGState in these resources (or any form inside) use real transparency? */
export function usesTransparency(doc: PDFDocument, resources: PDFDict | undefined, seen = new Set<string>()): boolean {
  if (!resources) return false;
  const eg = dictOf(doc, resources.get(N("ExtGState")));
  for (const [, v] of eg?.entries() ?? []) {
    const d = dictOf(doc, v);
    if (!d) continue;
    for (const k of ["ca", "CA"]) { const n = lookup(doc, d.get(N(k))); if (n !== undefined && Number(String(n)) < 1) return true; }
    const sm = lookup(doc, d.get(N("SMask")));
    if (sm !== undefined && nameOf(sm) !== "None") return true;
    const bm = nameOf(lookup(doc, d.get(N("BM"))));
    if (bm && bm !== "Normal" && bm !== "Compatible") return true;
  }
  const xo = dictOf(doc, resources.get(N("XObject")));
  for (const [, v] of xo?.entries() ?? []) {
    const d = dictOf(doc, v);
    if (!d) continue;
    if (d.has(N("SMask"))) return true;
    if (nameOf(d.get(N("Subtype"))) === "Form" && !seen.has(String(v))) { seen.add(String(v)); if (usesTransparency(doc, dictOf(doc, d.get(N("Resources"))), seen)) return true; }
  }
  return false;
}
