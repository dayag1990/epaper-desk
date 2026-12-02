/**
 * A small PDF content-stream reader: enough to read what Chromium (Skia) and Ghostscript write.
 * Operands are kept as their exact source text, so a stream can be rewritten without changing anything else.
 */
export interface Op {
  op: string;
  /** Operand tokens as written (arrays, dictionaries and strings are one token each). */
  args: string[];
}

const WS = new Set([0, 9, 10, 12, 13, 32]);
const DELIM = new Set([..."()<>[]{}/%"].map((c) => c.charCodeAt(0)));

class Lexer {
  pos = 0;
  constructor(readonly s: string) {}
  private ws() {
    const s = this.s;
    for (;;) {
      while (this.pos < s.length && WS.has(s.charCodeAt(this.pos))) this.pos++;
      if (s[this.pos] !== "%") return;
      while (this.pos < s.length && s[this.pos] !== "\n" && s[this.pos] !== "\r") this.pos++;
    }
  }
  private string() {
    const s = this.s;
    let depth = 0;
    for (; this.pos < s.length; this.pos++) {
      const c = s[this.pos];
      if (c === "\\") { this.pos++; continue; }
      if (c === "(") depth++;
      else if (c === ")" && --depth === 0) { this.pos++; return; }
    }
  }
  private regular() {
    const s = this.s;
    while (this.pos < s.length && !WS.has(s.charCodeAt(this.pos)) && !DELIM.has(s.charCodeAt(this.pos))) this.pos++;
  }
  /** Next token's source text, or null at the end. */
  next(): string | null {
    this.ws();
    const s = this.s;
    if (this.pos >= s.length) return null;
    const start = this.pos;
    const c = s[this.pos]!;
    if (c === "(") this.string();
    else if (c === "<" && s[this.pos + 1] === "<") { this.pos += 2; this.until(">>"); }
    else if (c === "<") { const e = s.indexOf(">", this.pos); this.pos = e < 0 ? s.length : e + 1; }
    else if (c === "[") { this.pos++; this.until("]"); }
    else if (c === "/") { this.pos++; this.regular(); }
    else if (c === "]" || c === ")" || c === "{" || c === "}") this.pos++;
    else if (c === ">") this.pos += s[this.pos + 1] === ">" ? 2 : 1;
    else this.regular();
    if (this.pos === start) this.pos++;
    return s.slice(start, this.pos);
  }
  private until(close: string) {
    for (;;) {
      this.ws();
      if (this.pos >= this.s.length) return;
      if (this.s.startsWith(close, this.pos)) { this.pos += close.length; return; }
      this.next();
    }
  }
}

const isOperand = (t: string) => /^[-+.\d(<[/]/.test(t) || t === "true" || t === "false" || t === "null";

export function parseContent(src: string): Op[] {
  const lx = new Lexer(src);
  const out: Op[] = [];
  let args: string[] = [];
  for (let t = lx.next(); t !== null; t = lx.next()) {
    if (isOperand(t)) { args.push(t); continue; }
    if (t === "BI") {
      // inline image: keep the whole block untouched. args[0] = its dictionary text, the rest is the raw block.
      const start = lx.pos - 2;
      const id = /\sID[\s]/g;
      id.lastIndex = lx.pos;
      const m = id.exec(src);
      if (!m) throw new Error("broken inline image in a content stream");
      const dict = src.slice(lx.pos, m.index);
      const ei = /[\s]EI(?=[\s]|$)/g;
      ei.lastIndex = m.index + m[0].length;
      const e = ei.exec(src);
      if (!e) throw new Error("unterminated inline image in a content stream");
      lx.pos = e.index + e[0].length;
      out.push({ op: "INLINE", args: [dict, src.slice(start, lx.pos)] });
      args = [];
      continue;
    }
    out.push({ op: t, args });
    args = [];
  }
  return out;
}

export function writeContent(ops: readonly Op[]): string {
  return ops.map((o) => (o.op === "INLINE" ? o.args[1]! : o.args.length ? `${o.args.join(" ")} ${o.op}` : o.op)).join("\n") + "\n";
}

export type Matrix = [number, number, number, number, number, number];
export const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];
/** a then b (PDF row-vector convention). */
export const mul = (a: Matrix, b: Matrix): Matrix => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];
