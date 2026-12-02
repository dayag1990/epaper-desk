/** The one-page preflight report: per page, pass or fail for each rule, the most ink, the lowest photo resolution and the fonts. */
import { palette, tints } from "@epaper/theme";
import type { Browser } from "playwright";
import { RULES, type PagePreflight } from "./preflight.js";
import type { PrintProfile } from "./profile.js";

export interface PreflightResult {
  pass: boolean;
  paper: string;
  date: string;
  profile: PrintProfile;
  pages: PagePreflight[];
  /** Problems with the whole-edition file (empty = its pages pass the same rules). */
  edition_problems: string[];
  at: string;
}

const esc = (s: unknown) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export function reportHtml(r: PreflightResult): string {
  const failed = r.pages.filter((p) => !p.pass).length;
  const verdict = r.pass ? "PASS: press-ready by every check below" : `FAIL: not press-ready (${failed ? `${failed} of ${r.pages.length} pages fail` : "the whole-edition file fails"})`;
  const compact = r.pages.length > 8;
  const head = `<tr><th>Rule</th>${r.pages.map((p) => `<th>P${String(p.page).padStart(2, "0")}</th>`).join("")}</tr>`;
  const cell = (pass: boolean) => (pass ? `<td>pass</td>` : `<td class="no">FAIL</td>`);
  const rows = RULES.map(([id, label]) => `<tr><th>${esc(label)}</th>${r.pages.map((p) => cell(!!p.rules.find((x) => x.id === id)?.pass)).join("")}</tr>`).join("");
  const nums = `<tr><th>Max total ink (limit ${r.profile.max_ink_pct}%)</th>${r.pages.map((p) => `<td>${p.max_ink_pct === null ? "?" : `${p.max_ink_pct}%`}</td>`).join("")}</tr>
<tr><th>Lowest photo ppi (minimum ${r.profile.min_image_ppi})</th>${r.pages.map((p) => `<td>${p.min_ppi ?? "none"}</td>`).join("")}</tr>
<tr><th>Photos under ${r.profile.image_ppi} ppi</th>${r.pages.map((p) => `<td>${p.below_target}</td>`).join("")}</tr>`;
  const fails = r.pages.flatMap((p) => p.rules.filter((x) => !x.pass).map((x) => `P${String(p.page).padStart(2, "0")} ${x.label}: ${x.detail}`)).concat(r.edition_problems.map((x) => `Whole edition: ${x}`));
  const first = r.pages[0];
  const details = first ? first.rules.map((x) => `<li><b>${esc(x.label)}</b>: ${esc(x.detail)}</li>`).join("") : "";
  const fonts = new Map<string, string>();
  for (const p of r.pages) for (const f of p.fonts) fonts.set(f.name.replace(/^[A-Z]{6}\+/, ""), `${f.type}, ${f.embedded ? "embedded" : "NOT embedded"}, ${f.subset ? "subset" : "NOT subset"}`);
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Preflight ${esc(r.paper)} ${esc(r.date)}</title><style>
@page{size:297mm 210mm;margin:9mm}
body{margin:0;color:${palette.press};font:${compact ? 7.5 : 9}pt/1.35 system-ui,"Noto Sans",sans-serif}
h1{font:700 15pt/1.2 Georgia,"Noto Serif",serif;margin:0 0 2pt}
h2{font:700 10pt/1.2 Georgia,"Noto Serif",serif;margin:7pt 0 2pt}
p,ul{margin:2pt 0}ul{padding-left:12pt}
table{border-collapse:collapse;width:100%}
th,td{border:0.5pt solid ${tints.line};padding:1.5pt 4pt;text-align:left}
td{text-align:center}
.verdict{border:1.5pt solid ${palette.press};padding:3pt 6pt;font-weight:700;display:inline-block}
.no{font-weight:700;color:${palette.press};border:1.5pt solid ${palette.proof}}
.cols{columns:2;column-gap:14pt}.muted{color:${palette.grey}}
</style></head><body>
<h1>Preflight report: ${esc(r.paper)}, ${esc(r.date)}</h1>
<p class="verdict">${esc(verdict)}</p>
<p class="muted">Profile ${esc(r.profile.name)}: ${esc(r.profile.standard)}, output intent ${esc(r.profile.icc.name)}, ink limit ${r.profile.max_ink_pct}%, photos ${r.profile.image_ppi} ppi (minimum ${r.profile.min_image_ppi}), hairlines ${r.profile.min_hairline_pt} pt. Checked ${esc(r.at)} UTC.</p>
<table>${head}${rows}${nums}</table>
${fails.length ? `<h2>What fails</h2><ul>${fails.slice(0, 12).map((f) => `<li>${esc(f)}</li>`).join("")}${fails.length > 12 ? `<li>and ${fails.length - 12} more</li>` : ""}</ul>` : ""}
<h2>Measured on page ${first?.page ?? ""}</h2><ul class="cols">${details}</ul>
<h2>Fonts</h2><ul class="cols">${[...fonts.entries()].map(([n, d]) => `<li>${esc(n)}: ${esc(d)}</li>`).join("")}</ul>
<p class="muted">Not checked here: the printer's own ICC profile, dot gain on the real press, plate size and imposition. These are Forme's own checks; no certified PDF/X validator has been run.</p>
</body></html>`;
}

export async function reportPdf(browser: Browser, r: PreflightResult): Promise<Buffer> {
  const ctx = await browser.newContext();
  try {
    const page = await ctx.newPage();
    await page.setContent(reportHtml(r), { waitUntil: "load" });
    let scale = 1;
    // one page, always: shrink until the content fits it
    for (;;) {
      const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true, scale });
      const { PDFDocument } = await import("pdf-lib");
      if ((await PDFDocument.load(pdf)).getPageCount() === 1 || scale <= 0.4) return pdf;
      scale -= 0.1;
    }
  } finally {
    await ctx.close();
  }
}
