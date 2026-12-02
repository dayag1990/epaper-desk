import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { PDFArray, PDFDocument, PDFName } from "pdf-lib";
import { analyzePage, type FontInfo, type PageAnalysis } from "./analyze.js";
import { gs, run } from "./gs.js";
import { N, PT_PER_MM, arrayNums, dictOf, lookup, nameOf, streamText } from "./pdfutil.js";
import type { PrintProfile } from "./profile.js";
import { blackTypePlates, maxInk } from "./raster.js";

export const RULES = [
  ["standard", "PDF/X mark and output intent"],
  ["colour", "CMYK only"],
  ["ink", "Total ink within limit"],
  ["black", "Black type and rules: 100% K, overprint"],
  ["fonts", "Fonts embedded and subset"],
  ["text", "Text is live and selectable"],
  ["images", "Photo resolution"],
  ["box", "Page box = trim size"],
  ["lines", "Hairlines"],
  ["transparency", "No transparency"],
  ["opens", "Opens clean (Ghostscript, Poppler)"],
] as const;
export type RuleId = (typeof RULES)[number][0];
export interface RuleResult { id: RuleId; label: string; pass: boolean; detail: string }
export interface PagePreflight {
  page: number;
  file: string;
  pass: boolean;
  rules: RuleResult[];
  max_ink_pct: number | null;
  min_ppi: number | null;
  /** Photos between the minimum and the target resolution: allowed, but listed. */
  below_target: number;
  fonts: FontInfo[];
}

export interface PreflightInput {
  file: string;
  /** Page number printed on the report (the file's first page unless `pdf_page` says otherwise). */
  page: number;
  pdf_page?: number;
  /** Per-page files must hold exactly one page. */
  single: boolean;
  w_mm: number;
  h_mm: number;
  profile: PrintProfile;
  icc_sha256: string;
  /** Text of the same page as drawn before conversion: every word must still be selectable. */
  source_text?: string;
}

const words = (s: string) => s.normalize("NFC").split(/\s+/).filter(Boolean);
/** Share of the source words still found (as often) in the print page's text. */
export function wordsKept(source: string, got: string): number {
  const have = new Map<string, number>();
  for (const w of words(got)) have.set(w, (have.get(w) ?? 0) + 1);
  const want = words(source);
  let ok = 0;
  for (const w of want) { const n = have.get(w) ?? 0; if (n > 0) { ok++; have.set(w, n - 1); } }
  return want.length ? ok / want.length : 1;
}

export async function pdfText(file: string, page: number): Promise<string> {
  const r = await run("pdftotext", ["-raw", "-enc", "UTF-8", "-f", String(page), "-l", String(page), file, "-"]);
  if (r.code !== 0) throw new Error(`pdftotext failed: ${r.stderr.slice(0, 200)}`);
  return r.stdout;
}

/** Messages Ghostscript or Poppler print while reading the file. Empty = opens clean. */
export async function openProblems(file: string): Promise<string[]> {
  const out: string[] = [];
  const note = (who: string, text: string) => { for (const l of text.split("\n")) if (l.trim()) out.push(`${who}: ${l.trim()}`); };
  const g = await gs(["-sDEVICE=nullpage", file]);
  if (g.code !== 0) out.push(`Ghostscript stopped with code ${g.code}`);
  // "map file cidfmap was not found" is about this machine's substitute fonts (our files embed every font), not about the file
  note("Ghostscript", `${g.stdout}\n${g.stderr}`.split("\n").filter((l) => /error|warning|\*\*\*\*/i.test(l) && !/map file cidfmap was not found/i.test(l)).join("\n"));
  const tmp = await mkdtemp(join(tmpdir(), "pf-open-"));
  try {
    for (const [cmd, args] of [["pdfinfo", [file]], ["pdffonts", [file]], ["pdftoppm", ["-r", "20", "-png", file, join(tmp, "p")]]] as const) {
      const r = await run(cmd, [...args]);
      if (r.code !== 0) out.push(`${cmd} stopped with code ${r.code}`);
      note(cmd, r.stderr);
    }
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
  return out.slice(0, 20);
}

function standardCheck(doc: PDFDocument, raw: Buffer, p: PrintProfile, iccSha: string): { pass: boolean; detail: string } {
  const bad: string[] = [];
  const x1 = p.standard === "PDF/X-1a:2001";
  const version = /^%PDF-(\d\.\d)/.exec(raw.subarray(0, 8).toString("latin1"))?.[1] ?? "?";
  const want = x1 ? "1.3" : "1.6";
  if (version !== want) bad.push(`PDF version ${version}, expected ${want}`);
  const info = dictOf(doc, doc.context.trailerInfo.Info);
  const text = (k: string) => { const v = info && lookup(doc, info.get(N(k))); return v && "decodeText" in (v as object) ? (v as { decodeText(): string }).decodeText() : undefined; };
  if (x1) {
    if (text("GTS_PDFXVersion") !== "PDF/X-1:2001" || text("GTS_PDFXConformance") !== "PDF/X-1a:2001") bad.push("the PDF/X-1a:2001 identification is missing");
  } else if (text("GTS_PDFXVersion") !== "PDF/X-4") bad.push("the PDF/X-4 identification is missing");
  if (!info || nameOf(info.get(N("Trapped"))) === undefined) bad.push("Trapped is not stated");
  if (!text("Title")) bad.push("no title");
  if (!doc.context.trailerInfo.ID) bad.push("no file identifier");
  if (doc.context.trailerInfo.Encrypt) bad.push("the file is encrypted");
  const intents = lookup(doc, doc.catalog.get(N("OutputIntents")));
  const intent = intents instanceof PDFArray && intents.size() === 1 ? dictOf(doc, intents.get(0)) : undefined;
  if (!intent) bad.push("no single output intent");
  else {
    if (nameOf(intent.get(N("S"))) !== "GTS_PDFX") bad.push("the output intent is not a PDF/X intent");
    const prof = intent.get(PDFName.of("DestOutputProfile"));
    if (!prof) bad.push("the output intent carries no ICC profile");
    else if (createHash("sha256").update(Buffer.from(streamText(doc, prof), "latin1")).digest("hex") !== iccSha) bad.push("the embedded ICC profile is not the profile asked for");
  }
  return { pass: !bad.length, detail: bad.length ? bad.join("; ") : `${p.standard}, PDF ${version}, output intent ${p.icc.name} embedded` };
}

function boxCheck(doc: PDFDocument, index: number, input: PreflightInput): { pass: boolean; detail: string } {
  const page = doc.getPage(index);
  const bad: string[] = [];
  const trim = arrayNums(doc, page.node.get(N("TrimBox")));
  const media = page.getMediaBox();
  if (!trim) return { pass: false, detail: "no TrimBox" };
  const w = (trim[2]! - trim[0]!) / PT_PER_MM, h = (trim[3]! - trim[1]!) / PT_PER_MM;
  if (Math.abs(w - input.w_mm) > 0.05 || Math.abs(h - input.h_mm) > 0.05) bad.push(`trim is ${w.toFixed(2)} x ${h.toFixed(2)} mm, expected ${input.w_mm} x ${input.h_mm} mm`);
  if (page.node.has(N("ArtBox"))) bad.push("both ArtBox and TrimBox are set");
  const extra = (media.width - (trim[2]! - trim[0]!)) / 2;
  if (!input.profile.marks.crop && !input.profile.marks.registration && !input.profile.bleed_mm && Math.abs(extra) > 0.05) bad.push("the media box is larger than the trim");
  if (input.single && doc.getPageCount() !== 1) bad.push(`${doc.getPageCount()} pages in a single-page file`);
  if (page.getRotation().angle !== 0) bad.push("the page is rotated");
  return { pass: !bad.length, detail: bad.length ? bad.join("; ") : `${w.toFixed(2)} x ${h.toFixed(2)} mm` };
}

export async function preflightPage(input: PreflightInput, raw: Buffer, opens?: string[]): Promise<PagePreflight> {
  const p = input.profile;
  const at = input.pdf_page ?? 1;
  const doc = await PDFDocument.load(raw, { updateMetadata: false });
  const tmpDir = await mkdtemp(join(tmpdir(), "pf-"));
  const rules: RuleResult[] = [];
  const rule = (id: RuleId, pass: boolean, detail: string) => rules.push({ id, label: RULES.find((r) => r[0] === id)![1], pass, detail });
  const attempt = async (id: RuleId, fn: () => Promise<{ pass: boolean; detail: string }>) => {
    // a rule that cannot be checked has not passed
    try { const r = await fn(); rule(id, r.pass, r.detail); } catch (e) { rule(id, false, `could not be checked: ${(e as Error).message.slice(0, 200)}`); }
  };
  let a: PageAnalysis | undefined;
  let ink: number | null = null;
  try {
    await attempt("standard", async () => standardCheck(doc, raw, p, input.icc_sha256));
    try { a = analyzePage(doc, at - 1, p.min_hairline_pt); } catch (e) { a = undefined; rule("colour", false, `the page could not be read: ${(e as Error).message.slice(0, 200)}`); }
    if (a) rule("colour", !a.badColour.length, a.badColour.length ? `found ${a.badColour.join(", ")}` : "DeviceCMYK / DeviceGray only");
    await attempt("ink", async () => {
      ink = await maxInk(input.file, at, p.ink_check_dpi, join(tmpDir, "p"));
      // the raster is 8 bit: up to 1% above the limit is rounding of four plates, not ink
      return { pass: ink <= p.max_ink_pct + 1, detail: `max ${ink}% (limit ${p.max_ink_pct}%)` };
    });
    await attempt("black", async () => {
      if (!a) return { pass: false, detail: "page not read" };
      const plates = await blackTypePlates(input.file, at, p.ink_check_dpi, join(tmpDir, "p"));
      const body = a.body;
      const share = body && body.glyphs ? body.black / body.glyphs : 0;
      const bad: string[] = [];
      const wordless = !a.glyphs && input.source_text !== undefined && !input.source_text.trim();
      if (a.fourColourBlack) bad.push(`${a.fourColourBlack} paints use four-colour black`);
      if (a.blackNoOverprint) bad.push(`${a.blackNoOverprint} black paints do not overprint`);
      if (!wordless && (!body || share < 0.99)) bad.push(`only ${Math.floor(share * 100)}% of the body text is 100% K overprint`);
      if (plates.dirty) bad.push(`separations: ${plates.dirty} black type pixels carry C, M or Y`);
      if (!wordless && !plates.clean) bad.push("separations: no pure black type found");
      if (wordless) return { pass: !bad.length, detail: bad.length ? bad.join("; ") : "no text on this page; rules are clean" };
      return { pass: !bad.length, detail: bad.length ? bad.join("; ") : `body ${body!.size_pt} pt ${Math.floor(share * 100)}% K only; ${a.blackPaints} black paints, all overprint; separations clean` };
    });
    if (a) {
      const loose = a.fonts.filter((f) => !f.embedded || !f.subset);
      rule("fonts", a.fonts.length > 0 && !loose.length, loose.length ? `not embedded or not subset: ${loose.map((f) => f.name).join(", ")}` : a.fonts.length ? `${a.fonts.length} fonts, all embedded and subset` : "no fonts found");
    } else rule("fonts", false, "page not read");
    await attempt("text", async () => {
      if (a && !a.glyphs && input.source_text !== undefined && !input.source_text.trim()) return { pass: true, detail: "no text on this page" };
      if (!a?.glyphs) return { pass: false, detail: "no text on the page: it may have been turned into a picture" };
      if (input.source_text === undefined) return { pass: true, detail: `${a.glyphs} glyphs of live text` };
      const kept = wordsKept(input.source_text, await pdfText(input.file, at));
      return { pass: kept >= 0.98, detail: `${a.glyphs} glyphs; ${(kept * 100).toFixed(1)}% of the words selectable` };
    });
    const ppis = a?.images.map((i) => i.ppi) ?? [];
    const minPpi = ppis.length ? Math.floor(Math.min(...ppis)) : null;
    const low = ppis.filter((v) => v < p.min_image_ppi - 0.5).length;
    const belowTarget = ppis.filter((v) => v >= p.min_image_ppi - 0.5 && v < p.image_ppi - 1).length;
    if (a) rule("images", !low, !ppis.length ? "no photos" : low ? `${low} of ${ppis.length} below ${p.min_image_ppi} ppi (lowest ${minPpi})` : `${ppis.length} photos, lowest ${minPpi} ppi${belowTarget ? `; ${belowTarget} under ${p.image_ppi}` : ""}`);
    else rule("images", false, "page not read");
    await attempt("box", async () => boxCheck(doc, at - 1, input));
    if (a) rule("lines", !a.hairlines, a.hairlines ? `${a.hairlines} lines under ${p.min_hairline_pt} pt (thinnest ${a.thinnest_pt!.toFixed(3)})` : a.thinnest_pt === null ? "no lines" : `thinnest ${a.thinnest_pt.toFixed(2)} pt`);
    else rule("lines", false, "page not read");
    if (a) rule("transparency", p.standard === "PDF/X-4" || !a.transparency.length, a.transparency.length ? `${p.standard === "PDF/X-4" ? "allowed in X-4: " : ""}${a.transparency.join(", ")}` : "none");
    else rule("transparency", false, "page not read");
    await attempt("opens", async () => { const problems = opens ?? (await openProblems(input.file)); return { pass: !problems.length, detail: problems.length ? problems.slice(0, 3).join("; ") : "no messages" }; });
    return { page: input.page, file: basename(input.file), pass: rules.every((r) => r.pass) && rules.length === RULES.length, rules, max_ink_pct: ink, min_ppi: minPpi, below_target: belowTarget, fonts: a?.fonts ?? [] };
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
}
