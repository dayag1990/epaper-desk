// What an ALREADY STORED page looks like: HTML, CSS and every line break. The golden files were made with the code of main
// before the short-story layout; golden.test.ts renders the same stored docs with today's code and compares.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PageDocSchema, type Article, type PageDoc } from "@epaper/core";
import { renderDocument, renderPage, type LayoutEngine, type Template } from "../src/index.js";
import { englishArticles, tpl, ROOT } from "./helpers.js";
import { showcase } from "./finish-fixture.js";

const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export interface Golden { name: string; html: string; css: string; editable: string; document: string; lines: string[] }

export function storedPages(): { name: string; doc: PageDoc; template: Template; articles: Article[] }[] {
  const planned = (JSON.parse(readFileSync(join(ROOT, "packages/layout/test/golden/main-pages.json"), "utf8")) as unknown[]).map((d) => PageDocSchema.parse(d));
  const arts = englishArticles().map((a) => ({ ...a, images: a.images.map((i) => ({ ...i, src: "data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACH5BAEAAAAALAAAAAABAAEAAAICRAEAOw==" })) }));
  const sc = showcase();
  return [
    ...planned.map((doc) => ({ name: `planned-p${doc.page.no}`, doc, template: tpl("broadsheet-en", doc.page.template), articles: arts })),
    { name: "finish-showcase", doc: sc.doc, template: sc.template, articles: sc.articles },
  ];
}

export async function goldenOf(eng: LayoutEngine): Promise<Golden[]> {
  const out: Golden[] = [];
  for (const p of storedPages()) {
    const r = renderPage(p.doc, p.template, p.articles);
    await eng.load(p.doc, p.template, p.articles);
    const lines = (await eng.lines()).map((l) => `${l.key}#${l.n}|${l.text}|${l.x0.toFixed(1)},${l.y0.toFixed(1)},${l.x1.toFixed(1)}`);
    out.push({ name: p.name, html: sha(r.html), css: sha(r.css), editable: sha(renderPage(p.doc, p.template, p.articles, { editable: true }).html), document: sha(renderDocument([r])), lines });
  }
  return out;
}
