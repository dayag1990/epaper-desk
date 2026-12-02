import { RejectError } from "./types.js";

const NO_DTD = "That XML has a DOCTYPE or ENTITY declaration. For safety we never read those. Remove it from the file and try again.";

/** Document type definitions and entity declarations are never read (no external files, no entity bombs). Throws in plain words. */
export function refuseDtd(xml: string): void {
  // an entity can only do harm once declared, so any "<!ENTITY" anywhere is refused, even quoted inside the text
  if (/<!\s*ENTITY/i.test(xml)) throw new RejectError(NO_DTD);
  // a DOCTYPE quoted inside CDATA or a comment is just text (web pages pasted into a story); walk past those
  let i = 0;
  while ((i = xml.indexOf("<", i)) >= 0) {
    const skip = xml.startsWith("<!--", i) ? "-->" : xml.startsWith("<![CDATA[", i) ? "]]>" : null;
    if (skip) {
      const end = xml.indexOf(skip, i + 4);
      if (end < 0) return; // unclosed: the parser rejects the file itself
      i = end + skip.length;
      continue;
    }
    if (/^<!\s*DOCTYPE/i.test(xml.slice(i, i + 20))) throw new RejectError(NO_DTD);
    i++;
  }
}
