import type { ExportRow, FlatPage, FlatPlan } from "../types";

/** Print order as facing pages: page 1 alone, then 2-3, 4-5, and the last page alone when the count is even. */
export function spreads<T>(pages: T[]): T[][] {
  const out: T[][] = pages.length ? [[pages[0]!]] : [];
  for (let i = 1; i < pages.length; i += 2) out.push(pages.slice(i, i + 2));
  return out;
}

export function pageProblem(p: FlatPage): { words: string; tone: "error" | "warn" } | null {
  if (p.overset) return { words: p.overset_pct > 0 ? `+${Math.round(p.overset_pct)}% over` : "Text runs over", tone: "error" };
  if (p.fill_pct !== null && p.fill_pct < 85) return { words: `${100 - p.fill_pct}% empty`, tone: "warn" };
  return null;
}

const CHECKS = [["colour", "Colour"], ["ink", "Ink limit"], ["images", "Lowest photo ppi"], ["fonts", "Fonts"], ["black", "Black text"]] as const;
export interface Check { state: "none" | "pass" | "fail"; rows: { name: string; found: string; pass: boolean }[]; note: string | null }

export function pageCheck(row: ExportRow | undefined, no: number): Check {
  const p = row?.press;
  if (!row || row.status !== "done" || !p) return { state: "none", rows: [], note: row?.status === "failed" ? "The print PDF could not be made." : "Not checked yet. Make the print PDF to check this page." };
  const stale = p.stale ? "Pages changed after this check. Make the print PDF again." : null;
  const pg = p.pages?.find((x) => x.page === no);
  if (pg) {
    const rows = CHECKS.flatMap(([id, name]) => {
      const r = pg.rules.find((x) => x.id === id);
      return r ? [{ name, found: id === "images" ? (pg.min_ppi === null ? "No photos" : `${pg.min_ppi} ppi`) : id === "ink" && pg.max_ink_pct !== null ? `${pg.max_ink_pct}%` : r.detail, pass: r.pass }] : [];
    });
    return { state: pg.rules.some((r) => !r.pass) ? "fail" : "pass", rows, note: stale };
  }
  // a check made before per-page results were kept: the lines that name this page
  const mine = p.failed.filter((f) => f.startsWith(`Page ${no},`));
  return { state: mine.length ? "fail" : p.pass ? "pass" : "none", rows: mine.map((f) => ({ name: f.slice(f.indexOf(",") + 2).split(":")[0]!, found: f.slice(f.indexOf(": ") + 2), pass: false })), note: stale ?? (mine.length ? null : p.pass ? "Preflight passed on every page." : "No failure is listed for this page. See the preflight report.") };
}

/** Number of print checks (page and rule) that fail, or null when the edition has not been checked. */
export function checksFailing(row: ExportRow | undefined): number | null {
  const p = row?.press;
  if (!row || row.status !== "done" || !p) return null;
  if (p.pages?.length) return p.pages.reduce((n, g) => n + g.rules.filter((r) => !r.pass).length, 0);
  return p.pass ? 0 : p.failed.length;
}

const n = (x: number, one: string, many: string) => `${x} ${x === 1 ? one : many}`;
export const statusLine = (plan: FlatPlan, failing: number | null) => [
  n(plan.pages.length, "page", "pages"),
  n(plan.placed, "story placed", "stories placed"),
  `${plan.tray_total} in the tray`,
  n(plan.pages.filter((p) => p.overset).length, "page overset", "pages overset"),
  failing === null ? "Print not checked yet" : n(failing, "print check failing", "print checks failing"),
];

/** "Thursday, 3 December 2026" */
export const longDate = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${iso.slice(0, 10)}T00:00:00Z`)).replace(/^(\w+) /, "$1, ").replace(",,", ",");
