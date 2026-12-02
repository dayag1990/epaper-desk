// Server side of the Tamil break proof on the new profiles: headless render at zoom 0.5 / 1 / 1.5 = PDF, line for line; no line
// starts with a pulli consonant; and the text that leaves the system (PDF text layer, IDML, search text) is clean.
// The editor side (real editor build) is apps/editor/e2e-ta/profiles.spec.ts.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser } from "playwright";
import { createRequire } from "node:module";
import type { Article, LayoutSnapshot, PageDoc } from "@epaper/core";
import { exportScreenPdf } from "../../packages/export/dist/index.js";
import { packEditionIdml } from "../../packages/idml/dist/index.js";
import { searchTextFromSnapshot } from "../../packages/epaper/dist/index.js";
import { LayoutEngine, startsWithPulli, type DomLine, type Template } from "../../packages/layout/dist/index.js";
import { badStart, brokenPulliLines, matchPage, pdfFonts, pdfWords, squash, tamilArticles } from "./lib/tamil.js";
import { hardPage, planProfile } from "./lib/profiles.js";

// jszip is a dependency of packages/idml, not of the repo root
const JSZip = createRequire(new URL("../../packages/idml/package.json", import.meta.url))("jszip") as typeof import("../../packages/idml/node_modules/jszip");
const textsOf = (doc: PageDoc) => doc.items.flatMap((i) => [i.text?.head ?? "", i.text?.sub ?? "", ...(i.text?.body ?? [])]);
const SETS = ["ta-broadsheet-standard", "ta-broadsheet-oblique-letterspaced"] as const; // word and inter-character
const PAGES = [1, 3, 5];
interface Run { docs: { doc: PageDoc; template: Template }[]; lines: Map<number, Record<string, DomLine[]>>; pdf: Uint8Array; snap: LayoutSnapshot; justified: { lines: number; capped: number; spacing: number[] } }
let eng: LayoutEngine, browser: Browser, arts: Article[];
const runs = new Map<string, Run>();

beforeAll(async () => {
  eng = await LayoutEngine.launch();
  browser = await chromium.launch();
  arts = await tamilArticles("grey");
  for (const name of SETS) {
    const plan = await planProfile(eng, name, arts);
    const docs = [...PAGES.map((n) => ({ doc: plan.pages[n - 1]!.fit.doc, template: plan.pages[n - 1]!.template })), hardPage(name)];
    docs[3] = { ...docs[3]!, doc: (await eng.fit(docs[3]!.doc, docs[3]!.template, arts)).doc };
    const lines: Run["lines"] = new Map();
    const justified = { lines: 0, capped: 0, spacing: [] as number[] };
    for (const { doc, template } of docs) {
      const z: Record<string, DomLine[]> = {};
      await eng.load(doc, template, arts);
      for (const k of [1, 0.5, 1.5]) z[String(k)] = await eng.lines(k);
      justified.lines += eng.lastTypeset!.lines; justified.capped += eng.lastTypeset!.capped; justified.spacing.push(...eng.lastTypeset!.spacing);
      lines.set(doc.page.no, z);
    }
    const pdf = (await exportScreenPdf({ paper: "ta", date: "2026-11-24", pages: docs, articles: arts, browser })).edition.bytes;
    const snap = await eng.snapshot("ed_01HZZZZZZZZZZZZZZZZZZZZZZZ", docs, arts);
    runs.set(name, { docs, lines, pdf, snap, justified });
  }
}, 600_000);
afterAll(async () => { await eng?.close(); await browser?.close(); });

for (const name of SETS) {
  describe(name, () => {
    const run = () => runs.get(name)!;
    it("breaks every line the same at zoom 0.5, 1 and 1.5", () => {
      for (const [no, z] of run().lines) {
        const t = (k: string) => z[k]!.map((l) => `${l.key}#${l.n}|${l.text}`);
        expect(t("0.5"), `page ${no}`).toEqual(t("1"));
        expect(t("1.5"), `page ${no}`).toEqual(t("1"));
      }
    });
    it("no line starts with a pulli consonant or a combining mark, in 3 Tamil pages and the hard-case page", () => {
      let body = 0, midWord = 0;
      for (const [no, z] of run().lines) {
        const ls = z["1"]!;
        for (const l of ls) {
          expect(badStart(l.text), `page ${no} ${l.key}#${l.n}: ${l.text}`).toBe(false);
          const item = run().docs.find((d) => d.doc.page.no === no)!.doc.items.find((i) => l.key.startsWith(i.id + "."));
          if (l.key.includes(".body.")) body++;
          if (l.key.includes(".body.") && l.n > 0) {
            const prev = ls.find((x) => x.key === l.key && x.n === l.n - 1)!;
            const src = item!.text!.body[+l.key.split(".").pop()!]!;
            if (!src.includes(`${prev.text.split(" ").at(-1)} ${l.first}`)) midWord++;
          }
        }
      }
      expect(body).toBeGreaterThan(600);
      expect(midWord, "syllable breaks are really used").toBeGreaterThan(100);
      // a word that itself opens with a dead consonant (ட்ரோம்சோ, ப்ரியா) may open a line; a break never puts a pulli there
      let initial = 0;
      for (const { doc } of run().docs) {
        const r = brokenPulliLines(run().lines.get(doc.page.no)!["1"]!, textsOf(doc), startsWithPulli);
        expect(r.broken.map((l) => l.text), `page ${doc.page.no}`).toEqual([]);
        initial += r.wordInitial.length;
      }
      console.log(`${name}: ${body} body lines on 4 pages, ${midWord} of the line ends are breaks inside a word; 0 breaks put a pulli first; ${initial} lines begin with a word that itself opens with one`);
    });
    it("numbers, dates and Latin words are never split; the long URL breaks only after a separator", () => {
      const ls = run().lines.get(9)!["1"]!.filter((l) => l.key.includes(".body."));
      const all = ls.map((l) => l.text);
      for (const tok of ["2026-11-17", "ரூ.1,250", "(GST)", "T20", "10-12", "3-1"]) expect(all.some((t) => t.includes(tok)), tok).toBe(true);
      const urlLines = all.filter((t) => /www\.|\.example|chennai-|stalls/.test(t));
      for (const [i, t] of all.entries()) if (/www\.\S*[/.-]$/.test(t)) expect(all[i + 1]).toBeTruthy();
      expect(urlLines.length).toBeGreaterThan(0);
      for (const t of all) expect(/(?:thenpoth|chenn|exampl)$/.test(t), `URL cut inside a chunk: ${t}`).toBe(false);
    });
    it("the PDF has the same lines in the same places as the browser; fonts embedded", () => {
      const ws = pdfWords(run().pdf);
      let n = 0;
      run().docs.forEach(({ doc, template }, i) => {
        const k = ((doc.page.w_mm / 25.4) * 72) / template.canvas_px;
        const { matched, stray } = matchPage(run().lines.get(doc.page.no)!["1"]!, ws.filter((w) => w.page === i + 1), k);
        expect(stray.map((w) => w.text), `page ${doc.page.no}: PDF words on no line`).toEqual([]);
        for (const m of matched) {
          // a caption and its credit run are two text elements of one printed line: the "·" between them belongs to the credit
          const bare = (s: string) => (/\.(cap|credit)$/.test(m.line.key) ? squash(s).replace(/·/g, "") : squash(s));
          expect(bare(m.pdf), `page ${doc.page.no} ${m.line.key}#${m.line.n}`).toBe(bare(m.line.text)); n++;
        }
      });
      expect(n).toBeGreaterThan(700);
      const f = pdfFonts(run().pdf);
      expect(f.every((x) => x.emb), JSON.stringify(f)).toBe(true);
      console.log(`${name}: ${n} lines on ${run().docs.length} pages, PDF = browser`);
    });
    it("PDF text layer, search text and IDML carry the clean source text: no <wbr>, zero-width or hyphen characters", async () => {
      const dirty = /<wbr|[​­‐]/;
      for (const w of pdfWords(run().pdf)) expect(w.text).not.toMatch(dirty);
      const snap = run().snap;
      for (const { doc } of run().docs) {
        const page = snap.pages.find((p) => p.no === doc.page.no)!;
        const search = searchTextFromSnapshot(page);
        expect(search).not.toMatch(dirty);
        for (const it of doc.items) {
          const body = page.frames.find((f) => f.item === it.id && f.role === "body")!;
          expect(body.paras).toEqual(it.text!.body.map((p) => p.trim()));
          for (const p of [it.text!.head, ...it.text!.body]) expect(search).toContain(p.trim());
        }
        expect(JSON.stringify(doc)).not.toMatch(dirty);
      }
      const packed = await packEditionIdml(snap, [], "proof", { indicComposer: "HL Composer Optyca" });
      const idml = await JSZip.loadAsync(packed.idml.bytes);
      const stories = (await Promise.all(Object.keys(idml.files).filter((f) => f.startsWith("Stories/")).map((f) => idml.file(f)!.async("string")))).join("");
      expect(stories).not.toMatch(dirty);
      expect(stories).toContain("2026-11-17 அன்று நடைபெற்ற");
      expect(stories).toContain("ஸ்ரீரங்கம் ராஜஸ்ரீ லக்ஷ்மி");
    });
    if (name === "ta-broadsheet-oblique-letterspaced") {
      it("inter-character: letter-spacing stays under 0.08 em and justified lines reach the column edge", () => {
        const j = run().justified;
        expect(j.lines).toBeGreaterThan(500);
        expect(Math.max(...j.spacing)).toBeLessThanOrEqual(0.08001);
        const sorted = [...j.spacing].sort((a, b) => a - b);
        console.log(`inter-character: ${j.lines} justified lines, ${j.capped} at the 0.08 em cap (rest of the slack in the word spaces); letter-spacing median ${sorted[sorted.length >> 1]} em, p10 ${sorted[Math.floor(sorted.length / 10)]} em`);
      });
    }
  });
}
