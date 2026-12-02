/**
 * DOM-side measuring. Every function here is SELF-CONTAINED (no imports, no closures) so
 * Playwright can serialise it into Chromium and the editor can call the very same code.
 * Declared with the DOM lib; the package tsconfig includes it.
 */

export interface FillArgs {
  fsPx?: number;
  padTB: number;
  canvas: number;
  wmm: number;
  hmm: number;
}
/** Prototype fillOf(): optionally sets the body size first. Returns the fill ratio (1 = full). */
export function domFill(a: FillArgs): number {
  // Never measure with a fallback font: font-display is block, so an unloaded face would give a wrong fill %.
  document.fonts.forEach((f) => {
    if (f.status !== "loaded") throw new Error(`Font "${f.family}" is ${f.status}, not loaded: wait for domReady() before measuring.`);
  });
  const page = document.querySelector(".page") as HTMLElement;
  if (a.fsPx != null) {
    page.dataset.fs = String(a.fsPx);
    page.style.setProperty("--fs", a.fsPx + "px");
  }
  const pr = page.getBoundingClientRect();
  const sr = (page.querySelector(".sheet") as HTMLElement).getBoundingClientRect();
  if (!pr.width) return 0;
  return (sr.height / pr.width + a.padTB / a.canvas) / (a.hmm / a.wmm);
}

/**
 * Holes: in a ruled (uneven) layout the stories of a row are stretched to the row's height, and a story whose text ends early
 * leaves empty paper under it. Returns that empty area as a fraction of the sheet. Self-contained (serialised into Chromium).
 */
export function domHoles(): number {
  const page = document.querySelector(".page") as HTMLElement | null;
  const sheet = page?.querySelector(".sheet") as HTMLElement | null;
  if (!page || !sheet) return 0;
  const sr = sheet.getBoundingClientRect();
  if (!sr.width || !sr.height) return 0;
  let free = 0;
  page.querySelectorAll<HTMLElement>(".story").forEach((s) => {
    if (s.dataset.kind === "ad") return;
    const last = s.lastElementChild;
    if (!last) return;
    const r = s.getBoundingClientRect();
    const cs = getComputedStyle(s);
    const content = last.getBoundingClientRect().bottom + parseFloat(cs.paddingBottom || "0") + parseFloat(cs.borderBottomWidth || "0");
    free += Math.max(0, r.bottom - content) * r.width;
  });
  return free / (sr.width * sr.height);
}

export interface RawFrame {
  item: string;
  role: string;
  x: number; // fractions of page width (0..1), origin page top-left
  y: number;
  w: number;
  h: number;
  fontPx?: number;
  fontFamily?: string;
  style?: string;
  text?: string;
  paras?: string[];
  cols?: number;
  gutterPx?: number;
  asset?: string;
  src?: string;
  natW?: number;
  natH?: number;
  focal?: [number, number];
  cutout?: boolean;
  /** newspaper finish (see D4): id suffix for a second frame of the same role, block style, drop cap, run-in dateline, rule kind, colours */
  sfx?: string;
  block?: "brief" | "quote" | "panel";
  dropcap?: boolean;
  dateline?: string;
  rule?: "hair" | "heavy" | "double";
  color?: string;
  tint?: string;
  /** frame width as a fraction of page width, used for the dpi rule */
}
export interface RawPage {
  pageW: number; // px (as laid out, includes zoom)
  pageHpx: number;
  frames: RawFrame[];
}

/** Collect the rectangle of every frame on the first .page, as fractions of the page width. */
export function domFrames(): RawPage {
  const page = document.querySelector(".page") as HTMLElement;
  const pr = page.getBoundingClientRect();
  const rect = (el: Element) => {
    const r = el.getBoundingClientRect();
    return { x: (r.left - pr.left) / pr.width, y: (r.top - pr.top) / pr.width, w: r.width / pr.width, h: r.height / pr.width };
  };
  const cs = (el: Element) => getComputedStyle(el);
  const fam = (el: Element) => cs(el).fontFamily.split(",")[0]!.replace(/["']/g, "").trim();
  const frames: RawFrame[] = [];
  const hex = (c: string): string | undefined => {
    const m = /rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/.exec(c);
    if (!m || (m[4] !== undefined && +m[4] === 0)) return undefined;
    return "#" + [m[1], m[2], m[3]].map((v) => (+v).toString(16).padStart(2, "0")).join("");
  };
  const ruled = page.classList.contains("ruled");
  /** an element the style hides (a pull quote prints no body) is not a frame */
  const shown = <T extends Element>(e: T | null): T | null => (e && getComputedStyle(e).display !== "none" ? e : null);
  const line = (item: string, sfx: string, role: "rule", x: number, y: number, w: number, h: number, rule: "hair" | "heavy" | "double", color: string | undefined) =>
    frames.push({ item, role, sfx, x: (x - pr.left) / pr.width, y: (y - pr.top) / pr.width, w: w / pr.width, h: h / pr.width, rule, color });
  const kindOf = (px: number, style: string): "hair" | "heavy" | "double" => (style === "double" ? "double" : px >= 3 ? "heavy" : "hair");
  const mast = page.querySelector(".mast");
  if (mast) frames.push({ item: "it_furniture", role: "masthead", ...rect(mast), fontPx: parseFloat(cs(mast.querySelector(".name") ?? mast).fontSize), fontFamily: fam(mast.querySelector(".name") ?? mast), text: (mast.textContent ?? "").replace(/\s+/g, " ").trim() });
  const strip = page.querySelector<HTMLElement>(".strip");
  if (strip) {
    frames.push({ item: "it_furniture", role: "strip", ...rect(strip), fontPx: parseFloat(cs(strip).fontSize), fontFamily: fam(strip), text: (strip.textContent ?? "").replace(/\s+/g, " ").trim() });
    if (ruled) {
      const r = strip.getBoundingClientRect(), c = cs(strip);
      const tw = parseFloat(c.borderTopWidth), bw = parseFloat(c.borderBottomWidth);
      if (tw > 0) line("it_furniture", "_top", "rule", r.left, r.top + tw / 2, r.width, 0, kindOf(tw, c.borderTopStyle), hex(c.borderTopColor));
      if (bw > 0) line("it_furniture", "_bottom", "rule", r.left, r.bottom - bw / 2, r.width, 0, kindOf(bw, c.borderBottomStyle), hex(c.borderBottomColor));
    }
  }
  page.querySelectorAll<HTMLElement>(".story").forEach((s) => {
    const item = s.dataset.item ?? "";
    const block = (s.dataset.block as "brief" | "quote" | "panel" | undefined) || undefined;
    const sr = s.getBoundingClientRect(), sc = cs(s);
    if (ruled && s.dataset.kind !== "ad") {
      const tw = parseFloat(sc.borderTopWidth), bw = parseFloat(sc.borderBottomWidth);
      if (block === "brief" || block === "panel") {
        const tint = block === "panel" ? hex(sc.backgroundColor) : undefined;
        frames.push({ item, role: "box", sfx: "", ...rect(s), block, color: hex(sc.borderTopColor), ...(tint ? { tint } : {}) });
      }
      if (block !== "brief" && tw > 0) line(item, "", "rule", sr.left, sr.top + tw / 2, sr.width, 0, kindOf(tw, sc.borderTopStyle), hex(sc.borderTopColor));
      if (block === "quote" && bw > 0) line(item, "2", "rule", sr.left, sr.bottom - bw / 2, sr.width, 0, kindOf(bw, sc.borderBottomStyle), hex(sc.borderBottomColor));
      const pb = getComputedStyle(s, "::before");
      if (pb.content !== "none" && pb.display !== "none" && parseFloat(pb.width) > 0) {
        const cg = parseFloat(getComputedStyle(page).getPropertyValue("--cg")) || 0;
        const k0 = pr.width / page.offsetWidth;
        line(item, "_v", "rule", sr.left - (cg * k0) / 2, sr.top, 0, sr.height, "hair", hex(pb.backgroundColor));
      }
    }
    s.querySelectorAll<HTMLElement>(".jump").forEach((j) => shown(j) && frames.push({ item, role: "jump", sfx: j.classList.contains("from") ? "_from" : "_to", ...rect(j), fontPx: parseFloat(cs(j).fontSize), fontFamily: fam(j), text: (j.textContent ?? "").trim(), block }));
    const by = shown(s.querySelector<HTMLElement>(".byline"));
    if (by) {
      const dl = by.dataset.dl ? ` \u00b7 ${by.dataset.dl}` : "";
      frames.push({ item, role: "byline", ...rect(by), fontPx: parseFloat(cs(by).fontSize), fontFamily: fam(by), style: by.dataset.style, text: ((by.textContent ?? "").trim() + dl).trim(), block });
    }
    const k = shown(s.querySelector(".kicker"));
    if (k) frames.push({ item, role: "kicker", ...rect(k), fontPx: parseFloat(cs(k).fontSize), fontFamily: fam(k), text: (k.textContent ?? "").trim(), block });
    const h = s.querySelector<HTMLElement>(".head");
    if (h) frames.push({ item, role: "head", ...rect(h), fontPx: parseFloat(cs(h).fontSize), fontFamily: fam(h), style: h.dataset.style, text: (h.textContent ?? "").trim(), block });
    const sub = s.querySelector<HTMLElement>(".sub");
    if (sub) frames.push({ item, role: "sub", ...rect(sub), fontPx: parseFloat(cs(sub).fontSize), fontFamily: fam(sub), style: sub.dataset.style, text: (sub.textContent ?? "").trim(), block });
    const fig = shown(s.querySelector<HTMLElement>(".fig"));
    if (fig) {
      const im = fig.querySelector("img");
      frames.push({
        item, role: s.dataset.kind === "ad" ? "ad" : "image", ...rect(fig),
        asset: fig.dataset.asset, src: im ? im.getAttribute("src") ?? undefined : undefined,
        natW: im ? im.naturalWidth : 0, natH: im ? im.naturalHeight : 0,
        focal: im ? ((im.style.objectPosition || "50% 50%").split(" ").map((v) => parseFloat(v) / 100) as [number, number]) : [0.5, 0.5],
      });
    }
    const cap = shown(s.querySelector<HTMLElement>(".cap"));
    if (cap) frames.push({ item, role: "caption", ...rect(cap), fontPx: parseFloat(cs(cap).fontSize), fontFamily: fam(cap), text: (cap.textContent ?? "").replace(/\s+/g, " ").trim() });
    const b = shown(s.querySelector<HTMLElement>(".body"));
    if (b) {
      const bs = cs(b);
      frames.push({
        item, role: "body", ...rect(b), fontPx: parseFloat(bs.fontSize), fontFamily: fam(b), style: b.dataset.style,
        cols: parseInt(bs.columnCount, 10) || 1, gutterPx: parseFloat(bs.columnGap) || 0,
        paras: Array.from(b.querySelectorAll("p")).map((p) => (p.textContent ?? "").trim()).filter(Boolean),
        block, dropcap: s.classList.contains("dc") || undefined, dateline: b.querySelector<HTMLElement>("p[data-dl]")?.dataset.dl || undefined,
      });
    }
  });
  return { pageW: pr.width, pageHpx: pr.height, frames };
}

/** Wait for fonts and images, so measuring happens after layout settles. */
export async function domReady(): Promise<void> {
  // A face is fetched lazily, when text first needs it, and fonts.ready can resolve before that starts:
  // ask for every declared face explicitly, then wait for anything still in flight.
  const faces: FontFace[] = [];
  document.fonts.forEach((f) => faces.push(f));
  await Promise.all(faces.map((f) => f.load().catch(() => null)));
  await document.fonts.ready;
  await Promise.all(
    Array.from(document.images).map((i) => (i.complete ? 0 : new Promise((r) => { i.onload = i.onerror = () => r(0); }))),
  );
  // Cut-out photos: the text wraps round the OUTLINE of the picture. The outline is read from the PNG's alpha channel (a canvas,
  // so it needs a picture the page may read: a data: URI, the same origin, or CORS headers). The right edge of the opaque
  // part, row by row, becomes a CSS polygon in % of the figure (a left float: the text runs down its right side), so the wrap
  // scales with the figure and is the same in the editor, the headless render and the PDF. When the picture cannot be read
  // (another origin without CORS, no alpha at all) nothing is set and the float's own rectangle is the shape.
  document.querySelectorAll<HTMLElement>(".cutbox").forEach((box) => {
    const fig = box.querySelector<HTMLElement>(".fig.cutout");
    const img = fig?.querySelector("img");
    if (!fig) return;
    if (!img || !img.naturalWidth || !img.naturalHeight) return;
    try {
      const sw = Math.min(img.naturalWidth, 200);
      const sh = Math.max(1, Math.round((img.naturalHeight * sw) / img.naturalWidth));
      const cv = document.createElement("canvas");
      cv.width = sw; cv.height = sh;
      const cx = cv.getContext("2d");
      if (!cx) return;
      cx.drawImage(img, 0, 0, sw, sh);
      const d = cx.getImageData(0, 0, sw, sh).data;
      const rows = Math.min(sh, 40);
      const imgPct = box.offsetHeight ? Math.min(100, (fig.offsetHeight / box.offsetHeight) * 100) : 100; // the photo's share of the float's height
      const pts: string[] = ["0% 0%"];
      let any = false, opaque = true;
      for (let r = 0; r < rows; r++) {
        // widest opaque extent of the rows of this band (top .. bottom of the band), so no part of the outline pokes out of the polygon
        const y0 = Math.floor((r * sh) / rows), y1 = Math.max(y0 + 1, Math.floor(((r + 1) * sh) / rows));
        let right = -1;
        for (let y = y0; y < y1; y++) for (let x = sw - 1; x > right; x--) if (d[(y * sw + x) * 4 + 3]! > 76) { right = x; break; }
        if (right >= 0) any = true; else opaque = false;
        if (right < sw - 1) opaque = false;
        const xr = right < 0 ? 0 : ((right + 1) / sw) * 100;
        pts.push(`${xr.toFixed(2)}% ${((y0 / sh) * imgPct).toFixed(2)}%`, `${xr.toFixed(2)}% ${((y1 / sh) * imgPct).toFixed(2)}%`);
      }
      // the caption under the photo is a plain rectangle of the same float
      pts.push(`100% ${imgPct.toFixed(2)}%`, "100% 100%", "0% 100%");
      if (any) box.style.setProperty("shape-outside", opaque ? "border-box" : `polygon(${pts.join(",")}) border-box`);
    } catch {
      /* tainted canvas: keep the rectangle */
    }
  });
}

export interface TypesetArgs {
  /** false: only fit the headlines and take any frozen lines apart again (do this before changing the body size). Default true. */
  justify?: boolean;
  /** Item id of the story being typed in (the editor): its paragraphs stay plain, justified by the browser, with the same breaks. */
  skip?: string | null;
}
export interface TypesetReport {
  heads: { item: string; level: string; px: number; lines: number; broken: boolean; over: boolean }[];
  /** inter-character mode: justified lines, how many hit the letter-spacing cap, and the spacing used on each (em). */
  lines: number;
  capped: number;
  spacing: number[];
}
/**
 * The opt-in typesetting that CSS cannot do, on every .page of the document; a page without data-typeset is left alone.
 * Idempotent. Self-contained (serialised into Chromium); the editor calls the same code. Call after domReady().
 *  1. headline copy-fit: every .head[data-fit] gets the largest size that fits its width in the level's line count;
 *  2. inter-character justification (data-justify): the browser's own lines are frozen (one nowrap span per line, textContent
 *     unchanged) and each line's slack goes to letter-spacing, capped, the rest to the word spaces. The last line of a
 *     paragraph is left alone. Chromium 131 has no text-justify, so this is the only way that is the same everywhere.
 */
export function domTypeset(a?: TypesetArgs): TypesetReport {
  const rep: TypesetReport = { heads: [], lines: 0, capped: 0, spacing: [] };
  const pages = Array.from(document.querySelectorAll<HTMLElement>(".page[data-typeset]"));
  type Raw = HTMLElement & { __epRaw?: string };
  for (const page of pages) {
    page.querySelectorAll<Raw>("p[data-frozen]").forEach((p) => {
      if (p.__epRaw != null) p.innerHTML = p.__epRaw;
      p.removeAttribute("data-frozen");
      p.style.removeProperty("text-align");
    });
    // ---- headlines
    page.querySelectorAll<HTMLElement>(".head[data-fit]").forEach((h) => {
      if (!h.offsetWidth || !(h.textContent ?? "").trim()) return;
      const chain = JSON.parse(h.dataset.fit!) as [number, number, number[], string][];
      const count = (): number => {
        const r = document.createRange();
        r.selectNodeContents(h);
        const rs = Array.from(r.getClientRects()).filter((c) => c.width > 0.5).sort((x, y) => x.top - y.top);
        let n = 0, last = -1e9;
        for (const c of rs) if (c.top > last + c.height * 0.5) { n++; last = c.top; }
        return n;
      };
      const at = (px: number) => { h.style.setProperty("font-size", px + "px", "important"); return { lines: count(), over: h.scrollWidth > h.clientWidth + 1 }; };
      const largest = (min: number, max: number, n: number): number | null => {
        const ok = (px: number) => { const m = at(px); return !m.over && m.lines <= n; };
        if (!ok(min)) return null;
        let lo = 0, hi = Math.floor((max - min) / 0.5);
        while (lo < hi) { const m = (lo + hi + 1) >> 1; if (ok(min + m * 0.5)) lo = m; else hi = m - 1; }
        return min + lo * 0.5;
      };
      /** fewest lines that still gives a headline a third of the way up the level, else the biggest size the level allows */
      const pick = ([min, max, ns]: [number, number, number[], string]): number | null => {
        let best: number | null = null;
        for (const n of [...ns].sort((x, y) => x - y)) {
          const px = largest(min, max, n);
          if (px == null) continue;
          if (px >= min + (max - min) / 3) return px;
          if (best == null || px > best) best = px;
        }
        return best;
      };
      h.classList.remove("hb");
      let px: number | null = null, level = chain[0]!;
      for (const l of chain) { px = pick(l); level = l; if (px != null) break; }
      let broken = false;
      if (px == null) {
        // too long for every level: only a word wider than the column may break between syllables; otherwise it takes more lines
        if (at(level[0]).over) { h.classList.add("hb"); broken = true; }
        const most = Math.max(...level[2]);
        for (let n = most; n <= most + 3 && px == null; n++) px = largest(level[0], level[1], n);
      }
      const final = px ?? level[0];
      const m = at(final);
      const deck = h.closest(".story")?.querySelector<HTMLElement>(".sub[data-deck-min]");
      if (deck) {
        deck.style.removeProperty("font-size");
        const own = parseFloat(getComputedStyle(deck).fontSize), cap = Math.max(parseFloat(deck.dataset.deckMin!), Math.round(final * 0.8 * 2) / 2);
        if (own > cap) deck.style.setProperty("font-size", cap + "px", "important");
      }
      rep.heads.push({ item: (h.closest(".story") as HTMLElement | null)?.dataset.item ?? "", level: level[3], px: final, lines: m.lines, broken, over: m.over || m.lines > Math.max(...level[2]) });
    });
    // a deck or kicker with a word wider than its column may use the syllable breaks too
    page.querySelectorAll<HTMLElement>(".sub, .kicker").forEach((el) => {
      el.classList.remove("hb");
      if (el.offsetWidth && el.scrollWidth > el.clientWidth + 1) el.classList.add("hb");
    });
    // ---- inter-character justification
    if (page.dataset.justify !== "inter-character" || a?.justify === false) continue;
    const capEm = parseFloat(page.dataset.lcap ?? "0.08");
    const k = page.getBoundingClientRect().width / page.offsetWidth;
    const seg = new Intl.Segmenter("ta", { granularity: "grapheme" });
    interface Line { body: HTMLElement; span: HTMLElement; fs: number; spaces: number; right: number; first: [Text, number]; last: [Text, number, number]; v0: number; v1: number; units: number; slack: number; ls: number }
    const todo: Line[] = [];
    const plan: { p: Raw; body: HTMLElement; starts: [Node, number][] }[] = [];
    // read every paragraph's natural lines first (one layout), then rebuild them all
    page.querySelectorAll<HTMLElement>(".story").forEach((s) => {
      if (a?.skip && s.dataset.item === a.skip) return;
      const body = s.querySelector<HTMLElement>(".body");
      if (!body || !body.offsetWidth) return;
      const cs = getComputedStyle(body);
      const n = parseInt(cs.columnCount, 10) || 1, gap = parseFloat(cs.columnGap) || 0;
      const colW = (body.offsetWidth - gap * (n - 1)) / n;
      const bx = body.getBoundingClientRect().left / k;
      body.querySelectorAll<Raw>(":scope > p").forEach((p) => {
        if (p.querySelector(".dc")) return;
        const starts: [Node, number][] = [[p, 0]];
        const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT);
        let top = NaN, col = -1;
        for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) {
          for (const g of seg.segment(t.data)) {
            if (/^\s+$/.test(g.segment)) continue;
            const r = document.createRange();
            r.setStart(t, g.index); r.setEnd(t, g.index + g.segment.length);
            const b = r.getClientRects()[0];
            if (!b || !b.width) continue;
            const c = Math.floor((b.left / k - bx + 1) / (colW + gap));
            if (!Number.isNaN(top) && (Math.abs(b.top - top) > b.height * 0.4 || c !== col)) starts.push([t, g.index]);
            if (Number.isNaN(top) || Math.abs(b.top - top) > b.height * 0.4 || c !== col) { top = b.top; col = c; }
          }
        }
        if (starts.length > 1) plan.push({ p, body, starts });
      });
    });
    const built: { body: HTMLElement; spans: HTMLElement[] }[] = [];
    for (const { p, body, starts } of plan) {
      const frags = starts.map((st, i) => {
        const r = document.createRange();
        r.setStart(st[0], st[1]);
        if (i + 1 < starts.length) r.setEnd(starts[i + 1]![0], starts[i + 1]![1]); else r.setEnd(p, p.childNodes.length);
        const f = r.cloneContents();
        f.querySelectorAll("wbr").forEach((x) => x.remove()); // a <wbr> breaks even inside nowrap
        return f;
      });
      p.__epRaw = p.innerHTML;
      p.setAttribute("data-frozen", "1");
      p.style.setProperty("text-align", "left");
      const spans = frags.map((f) => { const s = document.createElement("span"); s.className = "ln"; s.appendChild(f); s.style.setProperty("letter-spacing", "0.01px", "important"); return s; });
      p.replaceChildren(...spans.flatMap((s, i) => (i ? [document.createElement("br"), s] : [s])));
      built.push({ body, spans: spans.slice(0, -1) });
    }
    for (const { body, spans } of built) {
      const cs = getComputedStyle(body);
      const n = parseInt(cs.columnCount, 10) || 1, gap = parseFloat(cs.columnGap) || 0;
      const colW = (body.offsetWidth - gap * (n - 1)) / n;
      const bx = body.getBoundingClientRect().left / k;
      for (const s of spans) {
        const w = document.createTreeWalker(s, NodeFilter.SHOW_TEXT);
        let first: [Text, number] | null = null, last: [Text, number, number] | null = null, text = "";
        for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) {
          text += t.data;
          for (const g of seg.segment(t.data)) {
            if (/^\s+$/.test(g.segment)) continue;
            first ??= [t, g.index];
            last = [t, g.index, g.index + g.segment.length];
          }
        }
        if (!first || !last) continue;
        const fr = document.createRange();
        fr.setStart(first[0], first[1]); fr.setEnd(first[0], first[1] + 1);
        const x0 = fr.getClientRects()[0]!.left / k;
        const c = Math.floor((x0 - bx + 1) / (colW + gap));
        todo.push({ body, span: s, fs: parseFloat(getComputedStyle(s).fontSize), spaces: (text.replace(/^\s+|\s+$/g, "").match(/[ \u00a0]/g) ?? []).length, right: bx + c * (colW + gap) + colW, first, last, v0: 0, v1: 0, units: 0, slack: 0, ls: 0 });
      }
    }
    /** width left over on the line right now, for a given letter-spacing (the spacing after the last letter does not show) */
    const slackOf = (l: Line, ls: number) => {
      const r = document.createRange();
      r.setStart(l.last[0], l.last[1]); r.setEnd(l.last[0], l.last[2]);
      const rs = r.getClientRects();
      return l.right - (rs[rs.length - 1]!.right / k - ls);
    };
    for (const l of todo) l.v0 = slackOf(l, 0.01);
    for (const l of todo) l.span.style.setProperty("letter-spacing", "1px", "important");
    for (const l of todo) l.v1 = slackOf(l, 1);
    for (const l of todo) {
      l.units = (l.v0 - l.v1) / 0.99; // how much 1 px of spacing widens the visible line: the units - 1 of "slack / (units - 1)"
      const want = l.units > 0.5 ? 0.01 + l.v0 / l.units : 0;
      l.ls = Math.max(-0.02 * l.fs, Math.min(capEm * l.fs, want));
      if (want > capEm * l.fs) rep.capped++;
      l.span.style.setProperty("letter-spacing", l.ls.toFixed(4) + "px", "important");
    }
    for (const l of todo) l.slack = slackOf(l, l.ls);
    for (const l of todo) if (l.spaces && Math.abs(l.slack) > 0.05) l.span.style.setProperty("word-spacing", (l.slack / l.spaces - 0.005).toFixed(4) + "px", "important");
    rep.lines += todo.length;
    rep.spacing.push(...todo.map((l) => +(l.ls / l.fs).toFixed(4)));
  }
  return rep;
}

export interface DomLine {
  /** Stable id of the text element: "<item>.<role>[.<paragraph n>]" ("furniture.<class>.<n>" for masthead and strip). */
  key: string;
  /** Line number inside that element, 0-based, in visual order. */
  n: number;
  /** The words of the line joined by single spaces (as the source text spells them, NFC untouched). */
  text: string;
  first: string;
  /** Box of the line on the template canvas, CSS px relative to the .page top-left (zoom and transform divided out). */
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
/**
 * Every line of text on the first .page, as the browser broke it: per text element, split into words with Range rects and
 * grouped by line. Self-contained (serialised into Chromium). Positions are on the canvas, so they do not depend on the
 * zoom the page is shown at. Call after domReady().
 */
export function domLines(): DomLine[] {
  const page = document.querySelector(".page") as HTMLElement;
  const pr = page.getBoundingClientRect();
  const k = pr.width / page.offsetWidth; // transform scale of the page (editor zoom, print scale)
  const out: DomLine[] = [];
  const els: { el: Element; key: string }[] = [];
  page.querySelectorAll(".mast .name, .mast .tag, .strip > *").forEach((el, i) => els.push({ el, key: `furniture.${el.className || el.tagName.toLowerCase()}.${i}` }));
  page.querySelectorAll<HTMLElement>(".story").forEach((s) => {
    const item = s.dataset.item ?? "";
    s.querySelectorAll(".kicker, .head, .sub, .byline, .jump, .cap, .cap .credit").forEach((el) => els.push({ el, key: `${item}.${el.className.split(" ")[0]}` }));
    s.querySelectorAll(".body p").forEach((el, i) => els.push({ el, key: `${item}.body.${i}` }));
  });
  for (const { el, key } of els) {
    // plain elements: their own text node. Elements with break points or frozen lines: every text node inside, in order.
    const marked = !!el.querySelector(":scope wbr, :scope .nw, :scope .ln");
    const nodes: Text[] = [];
    if (marked) {
      const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let t = w.nextNode() as Text | null; t; t = w.nextNode() as Text | null) if (!(el.matches(".cap") && t.parentElement?.closest(".credit"))) nodes.push(t);
    } else {
      const t = Array.from(el.childNodes).find((c) => c.nodeType === 3) as Text | undefined;
      if (t) nodes.push(t);
    }
    if (!nodes.length) continue;
    // one Range per grapheme cluster, so a break inside a "word" (after a hyphen, say) shows up as a line change too
    type Cur = { text: string; first: string; sp: boolean; x0: number; y0: number; x1: number; y1: number };
    let cur: Cur | null = null;
    let n = 0;
    const flush = () => {
      if (cur) out.push({ key, n: n++, text: cur.text, first: cur.first, x0: cur.x0, y0: cur.y0, x1: cur.x1, y1: cur.y1 });
      cur = null;
    };
    let space = false;
    for (const tn of nodes) for (const g of new Intl.Segmenter("ta", { granularity: "grapheme" }).segment(tn.data)) {
      const at = g.index;
      const pos = at + g.segment.length;
      if (/^\s+$/.test(g.segment)) { space = true; continue; }
      const r = document.createRange();
      r.setStart(tn, at);
      r.setEnd(tn, pos);
      const b = r.getClientRects()[0];
      if (!b) continue;
      const box = { x0: (b.left - pr.left) / k, y0: (b.top - pr.top) / k, x1: (b.right - pr.left) / k, y1: (b.bottom - pr.top) / k };
      if (cur && Math.abs(box.y0 - cur.y0) > (box.y1 - box.y0) * 0.4) flush();
      if (!cur) cur = { text: "", first: "", sp: false, ...box };
      if (space && cur.text) { cur.text += " "; cur.sp = true; }
      space = false;
      cur.text += g.segment;
      if (!cur.sp) cur.first += g.segment;
      cur.x0 = Math.min(cur.x0, box.x0);
      cur.x1 = Math.max(cur.x1, box.x1);
      cur.y1 = Math.max(cur.y1, box.y1);
    }
    flush();
  }
  return out;
}

export interface SpaceStat {
  /** Column width in px (canvas). */
  col: number;
  /** Mean word gap of the line / the natural space of the font (1 = no stretching). */
  growth: number;
  /** Characters on the line, spaces included. */
  chars: number;
  /** Unused part of the line, 0..1 of the column (ragged-right look). */
  rag: number;
}
/**
 * How the body text sits in its columns: for every line of every body paragraph except the last line of a paragraph,
 * the word-space growth (justified text stretches spaces to fill the line), the characters per line and the rag.
 * Self-contained (serialised into Chromium); call after domReady().
 */
export function domSpaceStats(): SpaceStat[] {
  const out: SpaceStat[] = [];
  document.querySelectorAll<HTMLElement>(".body").forEach((b) => {
    const cs = getComputedStyle(b);
    const probe = document.createElement("span");
    probe.style.cssText = "position:absolute;white-space:pre;visibility:hidden";
    probe.style.font = cs.font;
    probe.style.fontVariationSettings = cs.fontVariationSettings;
    probe.style.fontFeatureSettings = cs.fontFeatureSettings;
    b.appendChild(probe);
    probe.textContent = "அ அ";
    const w2 = probe.getBoundingClientRect().width;
    probe.textContent = "அஅ";
    const space = w2 - probe.getBoundingClientRect().width;
    b.removeChild(probe);
    const n = parseInt(cs.columnCount, 10) || 1;
    const col = (b.offsetWidth - (parseFloat(cs.columnGap) || 0) * (n - 1)) / n;
    const k = b.getBoundingClientRect().width / b.offsetWidth; // transform scale
    b.querySelectorAll("p").forEach((p) => {
      const tn = p.firstChild as Text | null;
      if (!tn) return;
      const re = /\S+/g;
      let m: RegExpExecArray | null;
      const lines: { x0: number; x1: number; top: number; len: number }[][] = [];
      while ((m = re.exec(tn.data))) {
        const r = document.createRange();
        r.setStart(tn, m.index);
        r.setEnd(tn, m.index + m[0].length);
        const c = r.getClientRects()[0]!;
        const w = { x0: c.left / k, x1: c.right / k, top: Math.round(c.top / k), len: m[0].length };
        const l = lines[lines.length - 1];
        if (l && Math.abs(l[0]!.top - w.top) < 4 && w.x0 >= l[l.length - 1]!.x0) l.push(w);
        else lines.push([w]);
      }
      lines.forEach((l, i) => {
        if (i === lines.length - 1 || l.length < 2) return;
        const gaps = l.slice(1).map((w, j) => w.x0 - l[j]!.x1);
        out.push({
          col: Math.round(col),
          growth: gaps.reduce((a, g) => a + g, 0) / gaps.length / space,
          chars: l.reduce((a, w) => a + w.len, 0) + l.length - 1,
          rag: (col - (l[l.length - 1]!.x1 - l[0]!.x0)) / col,
        });
      });
    });
  });
  return out;
}
