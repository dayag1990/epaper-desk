import { useEffect, useRef, useState } from "react";
import type { Api } from "../api";
import type { ExportRow } from "../types";
import { printLabels, printUrl, type PrintPart } from "../lib/words";

const PARTS: PrintPart[] = ["pdf", "pages", "report"];

const download = (url: string) => {
  const a = document.createElement("a");
  a.href = url; a.download = "";
  document.body.append(a); a.click(); a.remove();
};

/**
 * Print PDF on the edition screen: three actions. A ready, up-to-date file downloads at once; otherwise the button
 * makes it (with progress) and downloads the part that was asked for. Viewers only get what is already there.
 */
export function PrintExports({ api, edition, row, canMake, busy, run, reload }: {
  api: Api; edition: string; row: ExportRow | undefined; canMake: boolean; busy: boolean;
  run: <T>(fn: () => Promise<T>, ok?: string) => Promise<T | undefined>; reload: () => void;
}) {
  const [want, setWant] = useState<{ id: string; part: PrintPart } | null>(null);
  const fired = useRef("");
  const working = row?.status === "queued" || row?.status === "running";
  const labels = printLabels(row);
  useEffect(() => {
    if (!want || row?.id !== want.id) return;
    const url = printUrl(row, want.part);
    if (row.status === "done" && url && fired.current !== want.id) { fired.current = want.id; download(url); setWant(null); }
    if (row.status === "failed") setWant(null);
  }, [want, row]);
  const make = async (part: PrintPart) => {
    const r = await run(() => api.exportEdition(edition, "pdf_press"), "Making the print PDF.");
    if (r) { setWant({ id: r.id, part }); reload(); }
  };
  if (!canMake && !row) return null;
  const p = row?.press;
  return (
    <div data-testid="print-exports">
      <h4>Print</h4>
      <div className="row wrap">
        {PARTS.map((part) => {
          const url = printUrl(row, part);
          if (url) return <a key={part} className="btn" href={url} download data-testid={`print-${part}`}>{labels[part]}</a>;
          return canMake ? <button key={part} data-testid={`print-${part}`} disabled={busy || working} onClick={() => make(part)}>{labels[part]}</button> : null;
        })}
        {canMake && row?.status === "done" && !p?.stale && <button className="link" disabled={busy} onClick={() => make("pdf")}>Make again</button>}
      </div>
      {working && (
        <p role="status" data-testid="print-progress">
          <progress max={100} value={p?.progress ?? 0} aria-label="Print PDF progress" /> {p?.message && p.message !== "started" ? p.message : "Waiting to start"} ({p?.progress ?? 0}%)
        </p>
      )}
      {row?.status === "failed" && <p className="flash bad" role="alert">The print PDF could not be made. {p?.message}</p>}
      {row?.status === "done" && p?.stale && <p className="muted">Pages changed since the last print PDF. Press a button to make a new one.</p>}
      {row?.status === "done" && p && !p.stale && (
        <p className="muted" data-testid="print-verdict">
          {p.pass ? "Preflight passed on every page." : "Preflight has not passed. The best file still downloads; the report says what fails."}
          {p.max_ink_pct !== null && ` Most ink ${p.max_ink_pct}%.`}{p.min_ppi !== null && ` Lowest photo ${p.min_ppi} ppi.`}
        </p>
      )}
      {row?.status === "done" && p && !p.pass && !p.stale && p.failed.length > 0 && <ul className="plain">{p.failed.slice(0, 3).map((f) => <li key={f}>{f}</li>)}</ul>}
    </div>
  );
}
