import { useEffect, useState } from "react";
import type { ScreenProps } from "../App";
import type { Overview } from "../types";
import { caps } from "../lib/roles";
import { checkDate, publishWarning, EDITION_WORDS, EXPORT_WORDS, FORMAT_WORDS, fillTone, fillWords, isBusy, nextStep, PAGE_WORDS, READER_WORDS, tomorrow } from "../lib/words";
import { FlashBar, useAction, useConfirm, useLoad } from "../ui";
import { PrintExports } from "./PrintExports";
import { Button, Chip, Field, Table, TableRow, Toggle, Toolbar } from "@epaper/theme/forme";
import { FORME } from "../ui-switch";
import { longDate } from "../lib/flat";
import { Flatplan } from "./Flatplan";
import type { EditionRow } from "../types";

type View = "flat" | "list";
/** Forme: the toolbar parts that belong to the list of editions (previous / next day, date, edition, view). */
interface Bar { rows: EditionRow[]; select: (id: string) => void; view: View; setView: (v: View) => void }

function Detail({ api, id, me, bar }: Pick<ScreenProps, "api" | "me"> & { id: string; bar?: Bar }) {
  const c = caps(me.role);
  const [overview, setOverview] = useState<Overview | null>(null);
  const [at, setAt] = useState("");
  const { error, reload } = useLoad(async () => { const o = await api.overview(id); setOverview(o); return o; }, [id], isBusy(overview));
  const { flash, busy, run } = useAction();
  const { ask, node } = useConfirm();
  const o = overview?.id === id ? overview : null;
  if (!o) return <p className="muted">{error ?? "Loading…"}</p>;
  const pdf = o.exports.find((e) => e.format === "pdf_screen");
  const cxml = o.exports.find((e) => e.format === "cxml");
  const idml = o.exports.find((e) => e.format === "idml");
  const approved = o.pages.length > 0 && o.pages.every((p) => p.status === "approved");
  const act = (fn: () => Promise<unknown>, ok: string) => async () => { if (await run(fn, ok)) reload(); };
  const live = o.reader && ["ready", "published", "scheduled"].includes(o.reader.status);
  const at_ = bar ? bar.rows.findIndex((r) => r.id === o.id) : -1; // newest first
  const go = (step: number) => { const r = bar?.rows[at_ + step]; if (r) bar!.select(r.id); };
  return (
    <section className={bar ? "fm-edition" : "card"} aria-label="Edition" data-testid="edition-detail">
      {bar && (
        <Toolbar label="Edition">
          <Button aria-label="Previous day" disabled={at_ < 0 || at_ >= bar.rows.length - 1} onClick={() => go(1)}>‹</Button>
          <Button aria-label="Next day" disabled={at_ <= 0} onClick={() => go(-1)}>›</Button>
          <span className="fm-date">{longDate(o.date)}</span>
          <select className="fm-select" aria-label="Edition" value={o.id} onChange={(e) => bar.select(e.target.value)}>
            {bar.rows.map((r) => <option key={r.id} value={r.id}>{r.date}{r.name ? ` · ${r.name}` : ""}</option>)}
          </select>
          <Toggle label="View" value={bar.view} options={[["flat", "Flatplan"], ["list", "List"]]} onChange={bar.setView} />
          <span className="fm-grow" />
          {c.workEditions && !o.frozen && <Button variant="primary" disabled={busy || o.status === "planning"} onClick={act(() => api.autoplan(id), "Planning started.")}>Run edition</Button>}
          {live ? <a className="fm-btn" href={`#/preview/${o.reader!.id}`} title="E-paper preview, for signed-in staff only">Open e-paper</a> : <Button disabled title="Make the PDF first: it builds the e-paper.">Open e-paper</Button>}
        </Toolbar>
      )}
      {bar && <FlashBar flash={flash} />}
      {bar && <Flatplan api={api} me={me} o={o} view={bar.view} busy={busy} run={run} reload={reload} />}
      <div className="row between wrap fm-pad"><h3>{bar ? "Edition " : ""}{o.date}{o.name ? ` · ${o.name}` : ""}</h3>{bar ? <Chip data-testid="edition-status">{EDITION_WORDS[o.status] ?? o.status}{o.frozen ? ", frozen" : ""}</Chip> : <span className="pill" data-testid="edition-status">{EDITION_WORDS[o.status] ?? o.status}</span>}</div>
      <p className="next fm-pad" data-testid="next-step">{bar ? nextStep(o).replace(/Auto-plan/g, "Run edition") : nextStep(o)}</p>
      {o.origin === "import" && <p className="muted" data-testid="import-note">Made from imported stories{o.stories ? `: ${o.stories.chosen} chosen for the pages${o.stories.left_out ? `, ${o.stories.left_out} left out for lack of room` : ""}` : ""}.</p>}
      {!bar && o.reader && (o.reader.status === "ready" || o.reader.status === "published" || o.reader.status === "scheduled") && <div className="row wrap"><a className="btn" href={`#/preview/${o.reader.id}`}>E-paper preview (signed-in staff only)</a></div>}
      {!bar && <FlashBar flash={flash} />}
      {!bar && c.workEditions && !o.frozen && <div className="row wrap"><button className={o.pages.length ? "" : "primary"} disabled={busy || o.status === "planning"} onClick={act(() => api.autoplan(id), "Planning started.")}>{o.pages.length ? "Plan again" : "Auto-plan"}</button></div>}
      <div className={bar ? "fm-pad" : undefined}>
      {!bar && o.pages.length > 0 && (
        <ul className="pages">
          {o.pages.map((p) => (
            <li key={p.id} data-testid="page" className={`page ${fillTone(p.fit_pct)}`}>
              <strong>Page {p.no}</strong>
              <span>{fillWords(p.fit_pct)}</span>
              <span className="bar"><i style={{ width: `${Math.min(100, p.fit_pct ?? 0)}%` }} /></span>
              <span className="pill">{PAGE_WORDS[p.status] ?? p.status}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="row wrap">
        {o.pages.length > 0 && <a className="btn" href={`/?edition=${o.id}`}>Open in the editor</a>}
        {c.workEditions && !o.frozen && o.pages.length > 0 && !approved && <button disabled={busy} onClick={async () => { if (await ask("Approve every page that is not approved yet? Approved pages are locked until someone reopens them.", "Approve all")) await act(() => api.approveAll(id), "Pages approved.")(); }}>Approve all pages</button>}
      </div>

      {c.workEditions && o.pages.length > 0 && o.status !== "planning" && (
        <>
          <h4>Export</h4>
          <div className="row wrap">
            <button className={o.origin === "import" && !pdf ? "primary" : ""} disabled={busy} onClick={act(() => api.exportEdition(id, "pdf_screen", o.frozen ? { build_epaper: false } : {}), "Making the PDF.")}>Make PDF</button>
            <button disabled={busy} onClick={act(() => api.exportEdition(id, "cxml"), "Making ContentXML.")}>Make ContentXML</button>
            <button disabled={busy} title="A zip with the .idml file and its Links folder, for InDesign" onClick={act(() => api.exportEdition(id, "idml"), "Making the InDesign file.")}>Make InDesign file (IDML)</button>
          </div>
        </>
      )}
      {o.exports.length > 0 && (
        <ul className="plain">
          {[pdf, cxml, idml].filter(Boolean).map((e) => <li key={e!.id} data-testid="export">{FORMAT_WORDS[e!.format] ?? e!.format}: {EXPORT_WORDS[e!.status] ?? e!.status} {e!.url && <a href={e!.url} download>Download</a>}</li>)}
        </ul>
      )}

      {!bar && o.pages.length > 0 && o.status !== "planning" && <PrintExports key={id} api={api} edition={id} row={o.exports.find((e) => e.format === "pdf_press")} canMake={c.workEditions} busy={busy} run={run} reload={reload} />}

      <h4>Readers</h4>
      <p data-testid="reader-status">{o.reader ? `${READER_WORDS[o.reader.status] ?? o.reader.status}${o.reader.version > 1 ? ` · version ${o.reader.version}` : ""}` : "No reader copy yet. Making the PDF builds it."}</p>
      {c.publish && !o.frozen && o.reader && (o.reader.status === "ready" || o.reader.status === "published" || o.reader.status === "scheduled") && (
        <div className="row wrap">
          {o.reader.status !== "published" && (
            <>
              <label>Go live at (leave empty for now)<input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>
              <button className="primary" disabled={busy} onClick={async () => { const q = o.origin === "import" ? publishWarning(o) + (at ? " It goes live at the time you chose." : "") : at ? "Schedule this edition to go live at the time you chose?" : "Publish to readers now? Anyone with the link can read it."; if (await ask(q, at ? "Schedule it" : "Publish now")) await act(() => api.publish(o.reader!.id, at ? new Date(at).toISOString() : undefined, o.origin === "import"), at ? "Scheduled." : "Published. Readers can see it now.")(); }}>{at ? "Schedule" : "Publish to readers"}</button>
            </>
          )}
          <button className="danger" disabled={busy} onClick={async () => { if (await ask("Roll back? The newest page fix is undone. If there is none, the edition goes back to not published.", "Roll back")) await act(() => api.rollback(o.reader!.id), "Rolled back.")(); }}>Roll back</button>
        </div>
      )}
      </div>
      {node}
    </section>
  );
}

export function Editions({ api, me, open }: ScreenProps & { open?: string }) {
  const c = caps(me.role);
  const { data, error, reload } = useLoad(() => api.editions(), []);
  const [date, setDate] = useState(tomorrow());
  const [sel, setSel] = useState<string | null>(open ?? null);
  useEffect(() => { if (open) setSel(open); }, [open]);
  const { flash, busy, run } = useAction();
  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const bad = checkDate(date);
    if (bad) return void run(async () => { throw new Error(bad); });
    const r = await run(() => api.createEdition(date), (x) => (x.existed ? "That date already has an edition. Opened it." : "Edition created."));
    if (r) { setSel(r.id); reload(); }
  };
  const rows = data?.items ?? [];
  const shown = sel ?? rows[0]?.id ?? null;
  const [view, setView] = useState<View>("flat");
  const newForm = c.workEditions && (
    <form className="row wrap fm-pad" onSubmit={create} aria-label="New edition">
      <Field label="Date of the edition"><input className="fm-input" type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></Field>
      <button className="fm-btn" disabled={busy}>Create edition</button>
    </form>
  );
  if (FORME) return (
    <>
      <h2 className="sr">Editions</h2>
      <FlashBar flash={flash} />
      {error && <div className="flash bad" role="alert">{error}</div>}
      {data && rows.length === 0 && <p className="muted fm-pad">No editions yet.{c.workEditions ? " Pick a date and press Create edition." : ""}</p>}
      {shown && <Detail key={shown} api={api} id={shown} me={me} bar={{ rows, select: setSel, view, setView }} />}
      {newForm}
      {rows.length > 0 && (
        <div className="fm-pad">
          <h3>All editions</h3>
          <Table label="All editions" head={["Date", "Status"]}>
            {rows.map((e) => <TableRow key={e.id} data-testid="edition-row" selected={e.id === shown} cells={[<button type="button" className="fm-rowlink" onClick={() => setSel(e.id)}>{e.date}{e.name ? ` · ${e.name}` : ""}</button>, `${EDITION_WORDS[e.status] ?? e.status}${e.frozen ? ", frozen" : ""}`]} />)}
          </Table>
        </div>
      )}
    </>
  );
  return (
    <>
      <div className="head"><h2>Editions</h2></div>
      {c.workEditions && (
        <form className="row wrap card" onSubmit={create} aria-label="New edition">
          <label>Date of the edition<input type="date" value={date} onChange={(e) => setDate(e.target.value)} required /></label>
          <button className="primary" disabled={busy}>Create edition</button>
        </form>
      )}
      <FlashBar flash={flash} />
      {error && <div className="flash bad" role="alert">{error}</div>}
      {data && data.items.length === 0 && <p className="muted">No editions yet.{c.workEditions ? " Pick a date and press Create edition." : ""}</p>}
      <ul className="list">
        {data?.items.map((e) => (
          <li key={e.id} data-testid="edition-row">
            <button className={`rowbtn card ${sel === e.id ? "sel" : ""}`} aria-expanded={sel === e.id} onClick={() => setSel(sel === e.id ? null : e.id)}>
              <strong>{e.date}{e.name ? ` · ${e.name}` : ""}</strong><span className="muted">{EDITION_WORDS[e.status] ?? e.status}{e.frozen ? " · frozen" : ""}</span>
            </button>
            {sel === e.id && <Detail api={api} id={e.id} me={me} />}
          </li>
        ))}
      </ul>
    </>
  );
}
