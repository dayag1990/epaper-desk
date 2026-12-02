import { describe, expect, it } from "vitest";
// @ts-expect-error plain script, also run by hand: node scripts/design-check.mjs
import { check, files, legacyCounts, problems } from "../../../scripts/design-check.mjs";

describe("Forme design check (docs/DESIGN.md)", () => {
  it("app chrome has no colour, font, shape, gradient or shadow outside the system", () => {
    expect(files().length).toBeGreaterThan(20);
    expect(check()).toEqual([]);
  });
  it("the old-look sheets (switch off) only get cleaner", () => {
    const max: Record<string, number> = { "packages/theme/theme.css": 20, "apps/admin/src/style.css": 8, "apps/editor/src/style.css": 28 };
    for (const [f, n] of Object.entries(legacyCounts() as Record<string, number>)) expect(n, f).toBeLessThanOrEqual(max[f]!);
  });
  it("catches each banned thing", () => {
    const bad = (css: string) => (problems("apps/x/src/a.css", css) as string[]).length;
    for (const css of [".a{color:#ff0000}", ".a{color:red}", ".a{background:rgb(1,2,3)}", ".a{font-family:Georgia,serif}", ".a{font:700 12px system-ui}", ".a{text-transform:uppercase}", ".a{letter-spacing:.08em}", ".a{border-radius:8px}", ".a{background:linear-gradient(var(--fm-white),var(--fm-black))}", ".a{box-shadow:0 1px 2px var(--fm-black)}"]) expect(bad(css), css).toBeGreaterThan(0);
    expect(bad(".a{color:var(--fm-black);font:600 14px/1.4 var(--fm-font);border-radius:var(--fm-radius);box-shadow:none;letter-spacing:-.01em}")).toBe(0);
    expect((problems("apps/x/src/a.tsx", 'const s = { color: "#abc", borderRadius: "4px" };') as string[]).length).toBe(2);
  });
});

describe("the switch cannot reach the newspaper page", () => {
  it("no rule of forme-chrome.css starts from a bare element or a class the page canvas uses", async () => {
    const fs = await import("node:fs");
    const css = fs.readFileSync(new URL("../forme-chrome.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
    // class names the page renderer writes (packages/layout), and elements a printed page uses
    const page = /^(\.(page|sheet|mast|name|tag|strip|grid|story|head|sub|byline|body|kicker|fig|cap|credit|jump|inner|cutout|cutbox|cutcap|empty)\b|(h[1-6]|p|div|span|article|figure|img|table)\b)/;
    const selectors = [...css.matchAll(/([^{}]+)\{/g)].flatMap((m) => m[1]!.split(/,(?![^(]*\))/)).map((x) => x.trim()).filter((x) => x.startsWith("html.forme "));
    expect(selectors.length).toBeGreaterThan(20);
    expect(selectors.filter((x) => page.test(x.slice("html.forme ".length)))).toEqual([]);
  });
});
