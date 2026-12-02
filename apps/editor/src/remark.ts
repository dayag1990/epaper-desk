import { tamilHtmlText } from "./layout";

/**
 * Templates with Tamil break points: after typing, rebuild the <wbr> / nowrap markup of what was edited from its own text, so
 * the editor keeps breaking lines exactly like the server. The text content never changes (nothing of this is saved), and the
 * caret stays on the same character. Do not call while an input method is composing.
 */
export function remark(field: HTMLElement): void {
  const targets = field.classList.contains("body") ? Array.from(field.children as HTMLCollectionOf<HTMLElement>).filter((c) => !c.hasAttribute("data-noedit")) : [field];
  const sel = getSelection();
  for (const el of targets) {
    const text = el.textContent ?? "";
    // an empty line holds the caret with a <br>; leave it alone
    if (!text || el.querySelector("br")) continue;
    const dc = el.querySelector<HTMLElement>(":scope > .dc");
    const tmp = document.createElement("div");
    tmp.innerHTML = tamilHtmlText(dc ? text.slice((dc.textContent ?? "").length) : text);
    if (dc) tmp.prepend(dc.cloneNode(true));
    if (tmp.innerHTML === el.innerHTML) continue;
    let caret: number | null = null;
    if (sel?.anchorNode && el.contains(sel.anchorNode)) {
      const r = document.createRange();
      r.selectNodeContents(el);
      r.setEnd(sel.anchorNode, sel.anchorOffset);
      caret = r.toString().length;
    }
    el.replaceChildren(...Array.from(tmp.childNodes));
    if (caret == null) continue;
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let left = caret;
    for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) {
      if (left <= n.data.length) { sel!.collapse(n, left); break; }
      left -= n.data.length;
    }
  }
}
