import type { Template } from "./template.js";

/**
 * Short-story pages (page.layout). EVERY rule is under .page.sf, so a page without a layout is not touched; the stylesheet is
 * only added for such pages (golden.test.ts holds older pages to what main printed).
 *  - headline size by rank: lead, second, brief
 *  - text ragged right (no stretched word spaces), the feed's source line as a small line of its own
 *  - briefs groups: lanes of short stories with hairlines between, a box only round a whole group
 *  - a story shorter than its row grows its photo instead of leaving empty paper
 */
export function shortCss(t: Template): string {
  const P = ".page.ruled.sf";
  return `
/* ---------- short-story layout ---------- */
${P} .grid{align-items:stretch;row-gap:18px}
${P} .story{display:flex;flex-direction:column}
${P} .story>*{flex:0 0 auto}
${P} .story>.fig{flex:1 0 auto;width:100%}
${P} .story.lead{border-top:var(--heavy) solid var(--rule)}
${P} .body{text-align:left}
${P} .body p.src{column-span:all;text-indent:0;font-size:.82em;line-height:1.4;font-style:italic;color:#4a463e;margin:.15em 0 0}
${P} .story.sh .body{font-size:calc(var(--fs) * var(--bs,1));max-width:44em}
${P} .story.sh .body p{text-indent:0}
/* the editor's empty "sub-headline" placeholder would push every line down and no longer match print: it only shows while that story is being typed in */
${P} .story:not(:has(:focus)) .sub:empty{display:none}
${P} .story.sh.rk-lead[data-cols="2"] .body{max-width:none}
${P} .story .head{margin:0 0 7px;letter-spacing:0}
${P} .story.rk-lead .head{font-size:calc(62px * var(--hs,1));line-height:1.08;letter-spacing:-.5px;margin:0 0 10px}
${P} .story.rk-second .head{font-size:calc(33px * var(--hs,1));line-height:1.15}
${P} .story.rk-brief .head{font-size:calc(20px * var(--hs,1));line-height:1.2;margin:0 0 5px}
${P} .story.rk-lead .sub{font-size:22px;line-height:1.34}
${P} .story.rk-second .sub{font-size:16.5px}
${P} .kicker{font-size:14px;margin:0 0 4px}
${P} .story.rk-lead .kicker{font-size:16px}
${P} .story.rk-brief .kicker{font-size:12px}
${P} .byline{font-size:12.5px;margin:2px 0 8px}
${P} .story.rk-brief .fig{margin:2px 0 8px}
${P} .story.rk-brief .fig.has-cap{margin-bottom:4px}
${P} .story.rk-brief .cap{margin-bottom:7px}
${P} .brg{grid-column:span var(--span,2);min-width:0;position:relative;display:flex;gap:var(--cg);border-top:var(--heavy) solid var(--rule);padding-top:9px}
${P} .brg:not(.rs)::before{content:"";position:absolute;left:calc(var(--cg) / -2);top:calc(var(--heavy) * -1);bottom:0;width:var(--hair);background:var(--rule)}
${P} .brg.boxed{border:var(--hair) solid var(--rule);border-top:var(--heavy) solid var(--red);padding:9px 9px 11px}
${P} .brg>.lane{flex:1 1 0;min-width:0;display:flex;flex-direction:column;justify-content:space-between;gap:11px;position:relative}
${P} .brg>.lane+.lane::before{content:"";position:absolute;left:calc(var(--cg) / -2);top:0;bottom:0;width:var(--hair);background:var(--rule)}
${P} .brg .story{border-top:var(--hair) solid var(--rule);padding-top:8px}
${P} .brg .story::before{display:none}
${P} .brg>.lane>.story:first-child{border-top:0;padding-top:0}
${P} .brg>.lane>.story:has(>.fig){flex:1 0 auto}
${P}[data-layout="picture-top"] .story.rk-lead>.fig{order:-2;margin-top:0}
${P}[data-layout="picture-top"] .story.rk-lead>.cap{order:-1}
`;
}
