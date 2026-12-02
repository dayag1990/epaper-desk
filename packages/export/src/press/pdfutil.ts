import { deflateSync } from "node:zlib";
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFNumber, PDFRawStream, PDFRef, PDFStream, decodePDFRawStream } from "pdf-lib";

export const N = (s: string) => PDFName.of(s);
export const lookup = (doc: PDFDocument, v: unknown): unknown => (v instanceof PDFRef ? doc.context.lookup(v) : v);
export const dictOf = (doc: PDFDocument, v: unknown): PDFDict | undefined => {
  const o = lookup(doc, v);
  if (o instanceof PDFDict) return o;
  if (o instanceof PDFStream) return o.dict;
  return undefined;
};
export const nameOf = (v: unknown): string | undefined => (v instanceof PDFName ? v.decodeText() : undefined);
export const numOf = (v: unknown): number | undefined => (v instanceof PDFNumber ? v.asNumber() : undefined);
export const arrayNums = (doc: PDFDocument, v: unknown): number[] | undefined => {
  const a = lookup(doc, v);
  return a instanceof PDFArray ? a.asArray().map((x) => numOf(lookup(doc, x)) ?? 0) : undefined;
};

export function streamText(doc: PDFDocument, v: unknown): string {
  const o = lookup(doc, v);
  if (o instanceof PDFRawStream) return Buffer.from(decodePDFRawStream(o).decode()).toString("latin1");
  throw new Error("a content stream could not be read");
}

/** Whole page content: all content streams joined. */
export function pageContent(doc: PDFDocument, index: number): string {
  const c = lookup(doc, doc.getPage(index).node.get(N("Contents")));
  if (c instanceof PDFArray) return c.asArray().map((r) => streamText(doc, r)).join("\n");
  return c ? streamText(doc, c) : "";
}

export function flateStream(doc: PDFDocument, text: string, dict: PDFDict | undefined = undefined): PDFRawStream {
  const data = deflateSync(Buffer.from(text, "latin1"));
  const d = dict ? dict.clone(doc.context) : doc.context.obj({});
  d.set(N("Filter"), N("FlateDecode"));
  d.delete(N("DecodeParms"));
  d.set(N("Length"), PDFNumber.of(data.length));
  return PDFRawStream.of(d, data);
}

export const PT_PER_MM = 72 / 25.4;
export const mmToPt = (mm: number) => mm * PT_PER_MM;
