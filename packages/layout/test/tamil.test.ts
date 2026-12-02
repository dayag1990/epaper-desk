import { describe, expect, it } from "vitest";
import { LATIN_MAX, breakParts, graphemes, startsWithPulli, tamilHtmlText, tamilUnits } from "../src/index.js";

/** textContent of the markup: tags out, entities back */
const text = (h: string) => h.replace(/<[^>]+>/g, "").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");

describe("Tamil break units", () => {
  it("merges every following dead consonant into the unit before it", () => {
    expect(tamilUnits("அளிக்கப்படுவது")).toEqual(["அ", "ளிக்", "கப்", "ப", "டு", "வ", "து"]);
    expect(tamilUnits("பொருளாதார")).toEqual(["பொ", "ரு", "ளா", "தா", "ர"]);
    expect(tamilUnits("காட்சி")).toEqual(["காட்", "சி"]);
  });
  it("keeps ஸ்ரீ, ஶ்ரீ and க்ஷ whole", () => {
    expect(tamilUnits("ஸ்ரீரங்கம்")).toEqual(["ஸ்ரீ", "ரங்", "கம்"]);
    expect(tamilUnits("ஶ்ரீ")).toEqual(["ஶ்ரீ"]);
    expect(tamilUnits("பக்ஷி")).toEqual(["ப", "க்ஷி"]);
    expect(tamilUnits("லக்ஷ்மி")).toEqual(["லக்ஷ்", "மி"]);
    expect(tamilUnits("ராஜஸ்ரீ")).toEqual(["ரா", "ஜ", "ஸ்ரீ"]);
  });
  it("a dead consonant opening a word joins the next unit; aytham stays with the unit before it", () => {
    expect(tamilUnits("ப்ரியா")).toEqual(["ப்ரி", "யா"]);
    expect(tamilUnits("அஃது")).toEqual(["அஃ", "து"]);
  });
  it("breaks only with two clusters on each side, never leaves a pulli consonant to open a line", () => {
    expect(breakParts("பொத்தான்")).toEqual(["பொத்", "தான்"]);
    expect(breakParts("அது")).toEqual(["அது"]);
    expect(breakParts("பொருள்")).toEqual(["பொருள்"]); // பொ + ருள்: one cluster before the only break
    const w = "அளிக்கப்படுவதாகவும்";
    const p = breakParts(w);
    expect(p.join("")).toBe(w);
    expect(p[0]).toBe("அளிக்");
    for (const x of p) { expect(startsWithPulli(x), x).toBe(false); }
    expect(graphemes(p.at(-1)!).length).toBeGreaterThanOrEqual(2);
    // the last word of a paragraph keeps two units after its last break
    expect(tamilUnits(breakParts("கூறினார்", 2).at(-1)!).length).toBeGreaterThanOrEqual(2);
  });
  it("knows a line that starts with a pulli consonant", () => {
    expect(startsWithPulli("ங்கிலிகளை")).toBe(true);
    expect(startsWithPulli("“ப் ")).toBe(true);
    expect(startsWithPulli("சங்கிலி")).toBe(false);
    expect(startsWithPulli("ஸ்ரீரங்கம்")).toBe(false);
    expect(startsWithPulli("ாக")).toBe(true);
  });
});

describe("Tamil markup", () => {
  const src = "2026-11-17 அன்று ரூ.1,250 மதிப்பில் (GST) T20 போட்டி; www.example.org/very/long/path/to/story.html பார்க்க & “அளிக்கப்படுவதாக” <b>.";
  const h = tamilHtmlText(src);
  it("never changes the text: tags removed, the source comes back exactly (no hyphen, no zero-width character)", () => {
    expect(text(h)).toBe(src);
    expect(h).not.toMatch(/[​­‐]/);
  });
  it("numbers, dates, Latin words are one nowrap span per token", () => {
    for (const tok of ["2026-11-17", "ரூ.1,250", "(GST)", "T20"]) expect(h).toContain(`<span class="nw">${tok}</span>`);
    expect(tamilHtmlText("2026-11-17-ல்")).toBe('<span class="nw">2026-11-17-ல்</span>');
  });
  it("a long URL may break after a separator, in chunks", () => {
    const u = "www.example.org/very/long/path/to/story.html";
    expect(u.length).toBeGreaterThan(LATIN_MAX);
    expect(h).toContain('<span class="nw">www.</span><wbr><span class="nw">example.</span>');
  });
  it("Tamil words get <wbr> between units, and no break leaves a pulli consonant first", () => {
    expect(tamilHtmlText("அளிக்கப்படுவது இன்று")).toContain("அளிக்<wbr>கப்<wbr>ப<wbr>டு");
    for (const part of h.replace(/<(?!wbr)[^>]+>/g, "").split("<wbr>").slice(1)) expect(startsWithPulli(part), part).toBe(false);
  });
  it("a last word of one single unit is glued to the word before it", () => {
    expect(tamilHtmlText("அவர் வந்தார் ஏன்?")).toContain('<span class="nw"> </span>ஏன்?');
    expect(tamilHtmlText("ஏன் அவர் வந்தார்")).not.toContain('class="nw"> <');
  });
  it("leaves Latin-only text as text apart from the nowrap spans", () => {
    expect(text(tamilHtmlText("plain English, 5 words."))).toBe("plain English, 5 words.");
  });
});
