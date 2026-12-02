/** What the console needs to know about a print (press) export, read from the export's log. */
export interface PressMeta {
  pass: boolean;
  profile: string;
  standard: string;
  max_ink_pct: number | null;
  min_ppi: number | null;
  zip_key: string;
  zip_name: string;
  report_key: string;
  report_name: string;
  failed: string[];
  /** Per page results (exports made since the flatplan; older ones have only the edition figures). */
  pages?: PressPageMeta[];
}
export interface PressPageMeta { page: number; max_ink_pct: number | null; min_ppi: number | null; rules: { id: string; pass: boolean; detail: string }[] }
type Line = { msg?: string; pct?: number; press?: PressMeta };
const lines = (log: unknown): Line[] => (Array.isArray(log) ? (log as Line[]) : []);
export const pressMeta = (log: unknown): PressMeta | undefined => [...lines(log)].reverse().find((l) => l.press)?.press;

export function pressView(r: { id: string; status: string; log?: unknown }) {
  const meta = pressMeta(r.log);
  const all = lines(r.log);
  return {
    // true only when a finished file passed every rule: anything else is shown as "preflight pending"
    pass: r.status === "done" && meta?.pass === true,
    progress: r.status === "done" ? 100 : [...all].reverse().find((l) => typeof l.pct === "number")?.pct ?? 0,
    message: all[all.length - 1]?.msg ?? "",
    zip_url: meta ? `/v1/exports/${r.id}/download?part=pages` : null,
    report_url: meta ? `/v1/exports/${r.id}/download?part=report` : null,
    max_ink_pct: meta?.max_ink_pct ?? null,
    min_ppi: meta?.min_ppi ?? null,
    failed: meta?.failed ?? [],
    pages: meta?.pages ?? [],
  };
}
