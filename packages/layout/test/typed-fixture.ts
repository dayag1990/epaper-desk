import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Article } from "@epaper/core";
import { ROOT, englishArticles } from "./helpers.js";

/** The 15 English fixture articles with the demo site's pictures inlined (no network in a test). */
export function typedArticles(): Article[] {
  return englishArticles().map((a) => ({
    ...a,
    images: a.images.flatMap((i) => {
      const file = i.src.split("/").pop()!;
      try { return [{ ...i, src: "data:image/jpeg;base64," + readFileSync(join(ROOT, "fixtures/demo-site/img", file)).toString("base64") }]; }
      catch { return []; }
    }),
  }));
}

/** What a feed that sends only summaries looks like: 30 words a story, no picture. */
export function summaries(n: number): Article[] {
  return englishArticles().slice(0, n).map((a, i) => ({ ...a, id: `art_SUM${i}` as never, images: [], body: [{ t: "p" as const, text: a.body.map((b) => b.text).join(" ").split(/\s+/).slice(0, 30).join(" ") }] }));
}
