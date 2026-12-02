import { describe, expect, it } from "vitest";
import { articleFrom, bodySize, glue, joinArticles, linesOf, textPageOf, type PageContent, type Run } from "../src/lib/article";
import { hashFor, parseHash } from "../src/lib/route";
import { spreadOf } from "../src/lib/spread";
import { storiesOf } from "../src/lib/stories";
import type { Zone } from "../src/lib/types";

const run = (x: number, y: number, size: number, text: string, w = text.length * size * 0.45): Run => ({ x, y, size, text, w });
/* the shape of a real front page: headline, standfirst, byline, a picture with caption and credit, drop cap, two columns */
const page: PageContent = {
  w: 600, h: 800, pictures: [[0.05, 0.25, 0.9, 0.2]],
  runs: [
    run(30, 100, 50, "Rail firm confirms", 400), run(30, 150, 50, "closures", 200),
    run(30, 175, 13, "Buses will replace trains on three weekends."),
    run(30, 192, 10, "OLIVIA MARSH"),
    run(30, 372, 8.5, "Equipment waiting near the station.", 160), run(194, 372, 7, "· Riverton Herald", 60), run(30, 383, 7, "illustration", 40),
    run(30, 440, 36, "T", 20),
    run(60, 400, 9, "rains between towns", 100), run(60, 415, 9, "will not run on three", 100), run(30, 430, 9, "weekends, adding twenty-", 130), run(30, 445, 9, "five minutes.", 60),
    run(40, 460, 9, "A second paragraph that", 120), run(30, 475, 9, "runs on", 40),
    run(300, 400, 9, "into the next", 70), run(373, 400, 9, "column.", 40),
  ],
};
const all = [[0, 0, 1, 1]];

describe("a story read out of the page", () => {
  it("joins runs into printed lines, with spaces only where there is a gap", () => {
    expect(linesOf([run(0, 10, 10, "con", 15), run(15, 10, 10, "fi", 8), run(23, 10, 10, "rmed", 20), run(48, 10, 10, "today", 25)]).map((l) => l.text)).toEqual(["confirmed today"]);
  });
  it("a justified space reported wider than its gap does not break the line", () => {
    expect(linesOf([run(70, 10, 9, "Riverton", 38), run(108, 10, 9, " ", 21), run(124, 10, 9, "and", 17)]).map((l) => l.text)).toEqual(["Riverton and"]);
  });
  const a = articleFrom(page, 1, all, "Rail firm confirms closures");
  it("tells the standfirst, byline, caption and credit apart from the body, and leaves the headline out", () => {
    expect(bodySize(linesOf(page.runs))).toBe(9);
    expect(a.deck).toBe("Buses will replace trains on three weekends.");
    expect(a.byline).toBe("Olivia Marsh");
    expect(a.pictures).toEqual([{ page: 1, rect: [0.05, 0.25, 0.9, 0.2], caption: "Equipment waiting near the station.", credit: "Riverton Herald illustration" }]);
  });
  it("puts the drop cap back, keeps real hyphens, splits at indents and runs on over columns", () => {
    expect(a.paragraphs).toEqual(["Trains between towns will not run on three weekends, adding twenty-five minutes.", "A second paragraph that runs on into the next column."]);
  });
  it("reads only what is inside the story's own rectangles", () => {
    expect(articleFrom(page, 1, [[0.45, 0.45, 0.5, 0.1]], "x").paragraphs).toEqual(["into the next column."]);
  });
  it("a story continued on another page reads as one", () => {
    const j = joinArticles([{ deck: "d", byline: "b", paragraphs: ["One.", "It was a"], pictures: [] }, { deck: "", byline: "", paragraphs: ["long night.", "Two."], pictures: [] }]);
    expect(j.paragraphs).toEqual(["One.", "It was a long night.", "Two."]);
    expect(j.deck).toBe("d");
    expect(glue("early-", "morning")).toBe("early-morning");
  });
  it("a drop cap that is a word of its own keeps its space; one that starts a word does not", () => {
    const one = (rest: string): PageContent => ({ w: 600, h: 800, pictures: [], runs: [run(10, 100, 40, "A", 20), run(40, 70, 9, rest, 200), run(10, 130, 9, "The team went home.", 100)] });
    expect(articleFrom(one("team of four has won."), 1, all, "x").paragraphs[0]).toMatch(/^A team of four/);
    expect(articleFrom(one("lthough it rained."), 1, all, "x").paragraphs[0]).toMatch(/^Although it rained/);
  });
  it("finds a caption that is hardly larger than the body, under its picture", () => {
    const p: PageContent = { w: 600, h: 800, pictures: [[0.05, 0.1, 0.9, 0.2]], runs: [run(30, 252, 8.53, "Rovers celebrate."), run(30, 280, 8.35, "ani came off the bench and scored the winner late on."), run(30, 295, 8.35, "It was a long night for the visitors from Marlow.")] };
    const r = articleFrom(p, 1, all, "x");
    expect(r.pictures[0]!.caption).toBe("Rovers celebrate.");
    expect(r.paragraphs[0]).toMatch(/^ani came off/);
  });
  it("leaves out the 'continued' lines", () => {
    const p: PageContent = { w: 100, h: 100, pictures: [], runs: [run(0, 10, 9, "Words here."), run(0, 30, 9, "Continued on page 4")] };
    expect(articleFrom(p, 1, all, "t").paragraphs).toEqual(["Words here."]);
  });
  it("gives search its lines", () => expect(textPageOf(page, 3).lines.some((l) => l.text === "into the next column.")).toBe(true));
});

describe("addresses", () => {
  it("every date, page and story has its own", () => {
    for (const r of [{ date: "latest", page: 1, story: null }, { date: "2026-12-03", page: 4, story: "art_1" }, { date: "2026-12-03", page: 2, story: "a b/c" }]) expect(parseHash(hashFor(r))).toEqual(r);
    expect(parseHash("")).toEqual({ date: "latest", page: 1, story: null });
    expect(parseHash("#/2026-12-03")).toEqual({ date: "2026-12-03", page: 1, story: null });
    expect(parseHash("#/latest/2/s/%E0%A4%ZZ").story).toBe("%E0%A4%ZZ");
  });
});

describe("stories of an edition", () => {
  const z = (id: string, article: string | null, y: number) => ({ id, article_id: article, title: id, url: null, rects: [[0, y, 1, 0.1]], confidence: 1, source: "auto" }) as unknown as Zone;
  it("are listed in reading order, and a continued story is one", () => {
    const s = storiesOf({ 2: { zones: [z("c2", "A", 0.5), z("d", null, 0.1)] }, 1: { zones: [z("b", "B", 0.6), z("a", "A", 0.1)] } });
    expect(s.map((x) => x.key)).toEqual(["A", "B", "d"]);
    expect(s[0]!.parts.map((p) => p.page)).toEqual([1, 2]);
  });
});

describe("spreads", () => {
  it("front page alone, then facing pairs", () => {
    expect([1, 2, 3, 4, 6].map((n) => spreadOf(n, 6))).toEqual([[1], [2, 3], [2, 3], [4, 5], [6]]);
  });
});
