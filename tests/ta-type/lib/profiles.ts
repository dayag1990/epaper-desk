// The three Tamil broadsheet profiles: planning exactly as the worker does, and a proof page with the hard cases of the break
// rule (dates, amounts, Latin words, a long URL, ஸ்ரீ, க்ஷ, words that open with a dead consonant, a one-unit last word).
import { join } from "node:path";
import type { Article, PageDoc } from "@epaper/core";
import { autoPlan, formatEditionDate, loadTemplateSet, type LayoutEngine, type PlanResult, type Template } from "../../../packages/layout/dist/index.js";
import { ROOT } from "./tamil.js";

export const PROFILES = ["ta-broadsheet-standard", "ta-broadsheet-oblique-letterspaced", "ta-broadsheet-ruled"] as const;
export const profile = (name: string): Template[] => loadTemplateSet(join(ROOT, "templates", name));
export const PROFILE_DATE = "24.11.2026";

export function planProfile(engine: LayoutEngine, name: string, arts: readonly Article[]): Promise<PlanResult> {
  const t = profile(name);
  return autoPlan(engine, arts, t, { sectionPages: t[0]!.section_order, date: formatEditionDate(new Date("2026-11-24T00:00:00Z"), t[0]!) });
}

export const HARD_PARAGRAPHS = [
  "2026-11-17 அன்று நடைபெற்ற கூட்டத்தில் ரூ.1,250 கோடி மதிப்பிலான திட்டங்கள் அறிவிக்கப்பட்டன; 10-12 மணி வரை 3-1 என்ற கணக்கில் (GST) T20 AI குறித்தும் விவாதிக்கப்பட்டது.",
  "ஸ்ரீரங்கம் ராஜஸ்ரீ லக்ஷ்மி பக்ஷிகள் சரணாலயம் அமைக்கப்படுவதாக அறிவிக்கப்பட்டுள்ளது. ப்ரியா ஸ்டாலின் ட்ராக்டர் அஃது பொத்தான் காட்சிப்படுத்தப்படுகின்றன ஏன்?",
  "விவரங்களை www.thenpothigai.example/2026/11/17/chennai-book-fair-stalls.html என்ற பக்கத்தில் பார்க்கலாம் என்று அதிகாரிகள் தெரிவித்துள்ளனர். பொருளாதார முன்னேற்றத்துக்கான நடவடிக்கைகள் மேற்கொள்ளப்படுகின்றன.",
];

/** A proof page of the set (page `no`): the hard paragraphs in narrow and wide stories. */
export function hardPage(name: string, no = 9): { doc: PageDoc; template: Template } {
  const t = profile(name).find((x) => x.id === "inner_a")!;
  const items = [2, 4, 2].map((span, i) => ({
    id: `it_h${i + 1}`, kind: "story", slot: `story_col_span-${span}-${i + 1}`, span, cols: span,
    text: { head: ["நகரில் அறிவிப்பு", "அளிக்கப்படுவதாக அறிவிக்கப்பட்டுள்ள பொருளாதார நடவடிக்கைகள்", "விவரம்"][i]!, sub: "அதிகாரிகள் தெரிவித்தனர்.", body: [HARD_PARAGRAPHS[i]!, HARD_PARAGRAPHS[(i + 1) % 3]!, HARD_PARAGRAPHS[(i + 2) % 3]!] },
    styles: { head: t.styles.head, sub: t.styles.sub, body: t.styles.body },
  }));
  const doc = {
    page: { no, size: t.size.id, w_mm: t.size.w_mm, h_mm: t.size.h_mm, template: t.id, body_pt: 9 },
    furniture: { masthead: t.furniture.masthead, tagline: t.furniture.tagline, strip: ["சோதனைப் பக்கம்", PROFILE_DATE, `${t.furniture.page_label} ${no}`] },
    items, status: "draft", rev: 1,
  } as unknown as PageDoc;
  return { doc, template: t };
}
