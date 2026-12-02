/** What the flatplan (admin Editions screen) shows, worked out from rows the edition already has. Pure: no database here. */
export interface FlatPage { id: string; no: number; doc: unknown; fit_pct: number | null; fit_report: unknown; snapshot: unknown; status: string; rev: number; updated_at: Date }
export interface FlatArticle { id: string; headline: string; section: string; source_id: string; data: unknown }
export interface FlatThumb { no: number; id: string; created_at: Date }

type Frame = { item: string; role: string; x: number; y: number; w: number; h: number; text?: string; overset?: boolean };
type Item = { id: string; kind: string; article_id?: string; cols?: number; span?: number; text?: { head?: string } };

const title = (s: string) => (s ? s[0]!.toUpperCase() + s.slice(1) : "");
export const wordCount = (data: unknown) => {
  const body = (data as { body?: unknown[] } | null)?.body ?? [];
  const text = body.map((p) => (typeof p === "string" ? p : (p as { text?: string })?.text ?? "")).join(" ").trim();
  return text ? text.split(/\s+/).length : 0;
};

export function flatplan(pages: FlatPage[], articles: FlatArticle[], sources: Map<string, string>, thumbs: FlatThumb[], only?: string[]) {
  const byId = new Map(articles.map((a) => [a.id, a]));
  const placed = new Set<string>();
  let stories = 0;
  const out = pages.map((p) => {
    const items = ((p.doc as { items?: Item[] } | null)?.items ?? []).filter((i) => i.kind !== "ad");
    const snap = (p.snapshot as { pages?: { w: number; h: number; frames: Frame[] }[] } | null)?.pages?.[0];
    const sections = new Map<string, number>();
    const list = items.map((i) => {
      if (i.article_id) placed.add(i.article_id);
      const a = i.article_id ? byId.get(i.article_id) : undefined;
      if (a?.section) sections.set(a.section, (sections.get(a.section) ?? 0) + 1);
      const frames = snap?.frames.filter((f) => f.item === i.id) ?? [];
      const depth = frames.length ? Math.max(...frames.map((f) => f.y + f.h)) - Math.min(...frames.map((f) => f.y)) : null;
      return { id: i.id, headline: i.text?.head || a?.headline || "Untitled", cols: i.cols ?? i.span ?? null, depth_mm: depth === null ? null : Math.round(depth), over: frames.some((f) => f.overset) };
    });
    stories += list.length;
    const report = p.fit_report as { overflow?: boolean; overflow_pct?: number } | null;
    const t = thumbs.find((x) => x.no === p.no);
    const section = p.no === 1 ? "Front" : title([...sections].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "");
    return {
      id: p.id, no: p.no, section, fill_pct: p.fit_pct, status: p.status, rev: p.rev,
      overset: !!report?.overflow || list.some((s) => s.over), overset_pct: report?.overflow_pct ?? 0,
      // the picture is of the last built e-paper; `stale` says the page was saved after it
      thumb: t ? { url: `/v1/epaper/preview-pages/${t.id}/image/400`, stale: p.updated_at > t.created_at } : null,
      sketch: !t && snap ? { w: snap.w, h: snap.h, frames: snap.frames.filter((f) => ["masthead", "head", "body", "image", "ad"].includes(f.role)).map((f) => ({ role: f.role, x: f.x, y: f.y, w: f.w, h: f.h })) } : null,
      stories: list,
    };
  });
  const wanted = only ? new Set(only) : null;
  const waiting = articles.filter((a) => !placed.has(a.id) && (!wanted || wanted.has(a.id)));
  return {
    pages: out, placed: stories, tray_total: waiting.length,
    tray: waiting.slice(0, 40).map((a) => ({ id: a.id, headline: a.headline, source: sources.get(a.source_id) ?? "", words: wordCount(a.data) })),
  };
}
