import type { MockSeed } from "./core";
import type { Template } from "../src/types";
import { pageCountText } from "@epaper/core";
import { LayoutEngine, autoPlan, loadTemplateSet } from "@epaper/layout";
import { fileURLToPath } from "node:url";
import { mixedEdition, shortStories } from "../../../packages/layout/test/short-fixture";

/** Short-story pages for the editor proof: two editions of our own synthetic stories, planned and numbered as one. */
export async function buildShortSeed(): Promise<MockSeed> {
  const eng = await LayoutEngine.launch();
  try {
    const set = loadTemplateSet(fileURLToPath(new URL("../../../templates/broadsheet-en", import.meta.url)));
    const mixed = mixedEdition(), short = shortStories().map((a) => ({ ...a, id: `${a.id}x` as typeof a.id }));
    const opts = { pages: 4, masthead: "Verdan Courier", date: "WEDNESDAY, 2 DECEMBER 2026" };
    const a = await autoPlan(eng, mixed, set, opts), b = await autoPlan(eng, short, set, opts);
    const all = [...a.pages, ...b.pages];
    const pages = all.map((p, i) => {
      const no = i + 1;
      // the second edition's pages follow the first: ids stay unique
      const items = i < a.pages.length ? p.doc.items : p.doc.items.map((it) => ({ ...it, id: `${it.id}x` as typeof it.id }));
      // the front's masthead bar counts every page of this joined edition, as the editor would keep it
      const furniture = no === 1 ? { ...p.doc.furniture!, strip: [p.doc.furniture!.strip[0]!, p.doc.furniture!.strip[1]!, pageCountText(all.length)] } : p.doc.furniture;
      return { id: `pg_sh${no}`, no, template_id: p.template.id, doc: { ...p.doc, page: { ...p.doc.page, no }, furniture, items } };
    });
    return { edition: { id: "ed_short", name: "Verdan Courier · demo edition", date: "2026-12-02" }, pages, templates: set as unknown as Template[], articles: [...mixed, ...short] };
  } finally { await eng.close(); }
}
