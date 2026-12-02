/** What the converted file still lacks to be the file we promise: exact boxes, the PDF/X identification, the output intent, marks. */
import { createHash } from "node:crypto";
import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFRef, PDFStream, PDFString, type PDFObject } from "pdf-lib";
import { N, dictOf, flateStream, mmToPt, pageContent } from "./pdfutil.js";
import type { PrintProfile } from "./profile.js";

export interface FinalizeOptions { w_mm: number; h_mm: number; profile: PrintProfile; icc: Buffer; title: string }

const MARK_GAP_MM = 3, MARK_LEN_MM = 6;

/** Crop and registration marks, drawn outside the trim in the registration colour. */
function marksContent(x0: number, y0: number, w: number, h: number, bleed: number, marks: { crop: boolean; registration: boolean }): string {
  const gap = bleed + mmToPt(MARK_GAP_MM), len = mmToPt(MARK_LEN_MM);
  const f = (n: number) => +n.toFixed(3);
  const line = (a: number, b: number, c: number, d: number) => `${f(a)} ${f(b)} m ${f(c)} ${f(d)} l S`;
  const out = ["q", "/EPAll CS 1 SCN", "0.3 w", "[] 0 d"];
  if (marks.crop) for (const [cx, sx] of [[x0, -1], [x0 + w, 1]] as const) for (const [cy, sy] of [[y0, -1], [y0 + h, 1]] as const) {
    out.push(line(cx + sx * gap, cy, cx + sx * (gap + len), cy), line(cx, cy + sy * gap, cx, cy + sy * (gap + len)));
  }
  if (marks.registration) {
    const r = len / 3, k = 0.5523 * r;
    const mid = gap + len / 2;
    for (const [cx, cy] of [[x0 + w / 2, y0 - mid], [x0 + w / 2, y0 + h + mid], [x0 - mid, y0 + h / 2], [x0 + w + mid, y0 + h / 2]] as const) {
      out.push(line(cx - len / 2, cy, cx + len / 2, cy), line(cx, cy - len / 2, cx, cy + len / 2));
      out.push(`${f(cx + r)} ${f(cy)} m ${f(cx + r)} ${f(cy + k)} ${f(cx + k)} ${f(cy + r)} ${f(cx)} ${f(cy + r)} c ${f(cx - k)} ${f(cy + r)} ${f(cx - r)} ${f(cy + k)} ${f(cx - r)} ${f(cy)} c ${f(cx - r)} ${f(cy - k)} ${f(cx - k)} ${f(cy - r)} ${f(cx)} ${f(cy - r)} c ${f(cx + k)} ${f(cy - r)} ${f(cx + r)} ${f(cy - k)} ${f(cx + r)} ${f(cy)} c S`);
    }
  }
  out.push("Q");
  return out.join("\n");
}

const xmp = (title: string, when: string) => `<?xpacket begin="﻿" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
<rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmlns:xmpMM="http://ns.adobe.com/xap/1.0/mm/" xmlns:pdf="http://ns.adobe.com/pdf/1.3/" xmlns:pdfxid="http://www.npes.org/pdfx/ns/id/">
<pdfxid:GTS_PDFXVersion>PDF/X-4</pdfxid:GTS_PDFXVersion>
<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${title.replace(/[<&>]/g, " ")}</rdf:li></rdf:Alt></dc:title>
<xmp:CreateDate>${when}</xmp:CreateDate><xmp:ModifyDate>${when}</xmp:ModifyDate><xmp:MetadataDate>${when}</xmp:MetadataDate>
<xmpMM:DocumentID>uuid:${createHash("sha256").update(title + when).digest("hex").slice(0, 32)}</xmpMM:DocumentID><xmpMM:VersionID>1</xmpMM:VersionID><xmpMM:RenditionClass>default</xmpMM:RenditionClass>
<pdf:Trapped>False</pdf:Trapped>
</rdf:Description></rdf:RDF></x:xmpmeta>
<?xpacket end="w"?>`;

export async function finalizePdf(raw: Uint8Array, o: FinalizeOptions): Promise<Buffer> {
  const doc = await PDFDocument.load(raw, { updateMetadata: false });
  const ctx = doc.context;
  const x1 = o.profile.standard === "PDF/X-1a:2001";
  const w = Math.round(mmToPt(o.w_mm) * 1000) / 1000, h = Math.round(mmToPt(o.h_mm) * 1000) / 1000;
  const bleed = mmToPt(o.profile.bleed_mm);
  const { crop, registration } = o.profile.marks;
  const margin = crop || registration ? bleed + mmToPt(MARK_GAP_MM + MARK_LEN_MM + 2) : bleed;
  doc.getPages().forEach((page, i) => {
    // the page top stays where it was drawn (see exactBoxes in pdf.ts)
    const m = page.getMediaBox();
    const x = m.x, y = m.y + m.height - h;
    page.setMediaBox(x - margin, y - margin, w + 2 * margin, h + 2 * margin);
    page.setCropBox(x - margin, y - margin, w + 2 * margin, h + 2 * margin);
    page.setTrimBox(x, y, w, h);
    page.setBleedBox(x - bleed, y - bleed, w + 2 * bleed, h + 2 * bleed);
    page.node.delete(N("ArtBox"));
    page.node.delete(N("Annots"));
    page.node.delete(N("StructParents"));
    page.node.delete(N("Tabs"));
    if (x1) page.node.delete(N("Group"));
    if (crop || registration) {
      const res = page.node.Resources()!;
      let cs = dictOf(doc, res.get(N("ColorSpace")));
      if (!cs) { cs = ctx.obj({}) as PDFDict; res.set(N("ColorSpace"), cs); }
      const fn = ctx.obj({ FunctionType: 2, Domain: [0, 1], C0: [0, 0, 0, 0], C1: [1, 1, 1, 1], N: 1 });
      cs.set(N("EPAll"), ctx.obj([PDFName.of("Separation"), PDFName.of("All"), PDFName.of("DeviceCMYK"), fn]));
      const body = `q\n${pageContent(doc, i)}\nQ\n${marksContent(x, y, w, h, bleed, o.profile.marks)}\n`;
      page.node.set(N("Contents"), ctx.register(flateStream(doc, body)));
    }
  });

  const now = new Date();
  const d = (n: number) => String(n).padStart(2, "0");
  const pdfDate = `D:${now.getUTCFullYear()}${d(now.getUTCMonth() + 1)}${d(now.getUTCDate())}${d(now.getUTCHours())}${d(now.getUTCMinutes())}${d(now.getUTCSeconds())}Z`;
  const info = ctx.obj({}) as PDFDict;
  info.set(N("Title"), PDFHexString.fromText(o.title));
  info.set(N("Producer"), PDFString.of("Forme print export (Chromium layout, Ghostscript colour)"));
  info.set(N("Creator"), PDFString.of("Forme"));
  info.set(N("CreationDate"), PDFString.of(pdfDate));
  info.set(N("ModDate"), PDFString.of(pdfDate));
  info.set(N("Trapped"), PDFName.of("False"));
  info.set(N("GTS_PDFXVersion"), PDFString.of(x1 ? "PDF/X-1:2001" : "PDF/X-4"));
  if (x1) info.set(N("GTS_PDFXConformance"), PDFString.of("PDF/X-1a:2001"));
  ctx.trailerInfo.Info = ctx.register(info);

  const profile = flateStream(doc, o.icc.toString("latin1"), ctx.obj({ N: 4 }) as PDFDict);
  const intent = ctx.obj({
    Type: "OutputIntent", S: "GTS_PDFX",
    OutputCondition: PDFString.of(o.profile.icc.condition),
    OutputConditionIdentifier: PDFString.of(o.profile.icc.name),
    RegistryName: PDFString.of(o.profile.icc.registry),
    Info: PDFString.of(o.profile.icc.name),
  }) as PDFDict;
  intent.set(N("DestOutputProfile"), ctx.register(profile));
  doc.catalog.set(N("OutputIntents"), ctx.obj([ctx.register(intent)]) as PDFArray);
  for (const k of ["Metadata", "StructTreeRoot", "MarkInfo", "ViewerPreferences"]) doc.catalog.delete(N(k));
  if (!x1) {
    const data = Buffer.from(xmp(o.title, now.toISOString().slice(0, 19) + "Z"), "utf8");
    doc.catalog.set(N("Metadata"), ctx.register(ctx.stream(data, { Type: "Metadata", Subtype: "XML" })));
  }
  const id = PDFHexString.of(createHash("md5").update(raw).update(o.title).digest("hex"));
  ctx.trailerInfo.ID = ctx.obj([id, id]);
  // objects nothing points to any more (replaced streams, the old Info) are left out of the saved file
  prune(doc);
  const out = Buffer.from(await doc.save({ useObjectStreams: false, updateFieldAppearances: false }));
  out.write(`%PDF-1.${x1 ? 3 : 6}`, 0, "latin1"); // pdf-lib always writes 1.7; the header is 8 bytes either way
  return out;
}

function prune(doc: PDFDocument) {
  const keep = new Set<string>();
  const queue: PDFObject[] = [doc.context.trailerInfo.Root!, doc.context.trailerInfo.Info!];
  while (queue.length) {
    const o = queue.pop()!;
    if (o instanceof PDFRef) {
      if (keep.has(o.toString())) continue;
      keep.add(o.toString());
      const t = doc.context.lookup(o);
      if (t) queue.push(t);
    } else if (o instanceof PDFArray) queue.push(...o.asArray());
    else if (o instanceof PDFDict) queue.push(...o.values());
    else if (o instanceof PDFStream) queue.push(...o.dict.values());
  }
  for (const [ref] of doc.context.enumerateIndirectObjects()) if (!keep.has(ref.toString())) doc.context.delete(ref);
}
