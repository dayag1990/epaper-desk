// An existing stored page (the frozen demo edition is re-rendered for its print PDF) must not move by a pixel. The golden files
// in golden/ were produced by the code of main (commit 7b5c619), before the short-story layout was added.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LayoutEngine } from "../src/index.js";
import { goldenOf, type Golden } from "./golden-lib.js";
import { ROOT } from "./helpers.js";

const want = JSON.parse(readFileSync(join(ROOT, "packages/layout/test/golden/main-render.json"), "utf8")) as Golden[];
let eng: LayoutEngine, got: Golden[];
beforeAll(async () => { eng = await LayoutEngine.launch(); got = await goldenOf(eng); }, 120000);
afterAll(async () => { await eng?.close(); });

describe("stored broadsheet-en pages render as on main", () => {
  it("covers four planned pages and the newspaper-finish showcase page", () => {
    expect(got.map((g) => g.name)).toEqual(want.map((g) => g.name));
    expect(want.length).toBe(5);
  });
  for (const w of want) {
    it(`${w.name}: identical HTML, CSS, editor HTML and document`, () => {
      const g = got.find((x) => x.name === w.name)!;
      expect({ html: g.html, css: g.css, editable: g.editable, document: g.document }).toEqual({ html: w.html, css: w.css, editable: w.editable, document: w.document });
    });
    it(`${w.name}: identical line breaks (${w.lines.length} lines)`, () => {
      expect(got.find((x) => x.name === w.name)!.lines).toEqual(w.lines);
    });
  }
});
