import { useState } from "react";
import { Button, Chip, Message, PageThumb, Panel, Panels, StatusLine, Table, TableRow } from "@epaper/theme/forme";
import type { ScreenProps } from "../App";
import type { FlatPage, FlatPlan, Overview } from "../types";
import { fillWords, PAGE_WORDS } from "../lib/words";
import { caps } from "../lib/roles";
import { useLoad } from "../ui";
import { checksFailing, pageCheck, pageProblem, spreads, statusLine, type Check } from "../lib/flat";
import { PrintExports } from "./PrintExports";

const editorUrl = (edition: string, page?: string, place?: string) => `/?edition=${encodeURIComponent(edition)}${page ? `&page=${encodeURIComponent(page)}` : ""}${place ? `&place=${encodeURIComponent(place)}` : ""}`;

/** The page drawn from its layout when there is no picture of it yet: bars where the headlines, text and photos sit. */
function Sketch({ s }: { s: FlatPage["sketch"] }) {
  if (!s) return <span />;
  const fill = (role: string) => (role === "head" || role === "masthead" ? "var(--fm-secondary)" : role === "image" ? "var(--fm-workspace)" : "var(--fm-hairline)");
  return (
    <svg viewBox={`0 0 ${s.w} ${s.h}`} aria-hidden="true">
      {s.frames.map((f, i) => <rect key={i} x={f.x} y={f.y} width={f.w} height={f.role === "head" ? Math.min(f.h, 8) : f.h} style={{ fill: fill(f.role), opacity: f.role === "body" ? 0.55 : 1 }} />)}
    </svg>
  );
}

const statusChip = (p: FlatPage, check: Check) => {
  if (p.overset) return <Chip tone="error">Overset</Chip>;
  if (check.state === "fail") return <Chip tone="error">Print check failed</Chip>;
  if (p.status === "subbed") return <Chip tone="review">In review</Chip>;
  return <Chip tone={p.status === "approved" ? "outline" : "plain"}>{PAGE_WORDS[p.status] ?? p.status}</Chip>;
};

export function Flatplan({ api, me, o, view, busy, run, reload }: Pick<ScreenProps, "api" | "me"> & {
  o: Overview; view: "flat" | "list"; busy: boolean;
  run: <T>(fn: () => Promise<T>, ok?: string) => Promise<T | undefined>; reload: () => void;
}) {
  const c = caps(me.role);
  const stamp = o.pages.map((p) => `${p.id}:${p.status}:${p.fit_pct}`).join() + (o.reader ? `${o.reader.status}${o.reader.version}` : "");
  const [tick, setTick] = useState(0);
  const { data, error } = useLoad(() => api.flatplan(o.id), [o.id, stamp, tick]);
  const [pick, setPick] = useState<string | null>(null);
  const plan: FlatPlan | null = data?.edition_id === o.id ? data : null;
  const press = o.exports.find((e) => e.format === "pdf_press");
  if (!plan) return error ? <Message tone="error">{error}</Message> : <p className="muted">Loading the pages…</p>;
  const page = plan.pages.find((p) => p.id === pick) ?? plan.pages[0];
  const open = (p: FlatPage) => location.assign(editorUrl(o.id, p.id));
  const check = page ? pageCheck(press, page.no) : null;
  const canEdit = c.workEditions && !o.frozen;
  const autofit = async () => {
    if (!page) return;
    // saving the page as it stands makes the server fit it again (same rules as the editor: locks, approval, frozen)
    if (await run(async () => { const cur = await api.page(page.id); return api.savePage(page.id, cur.doc, cur.rev); }, `Fitting page ${page.no}.`)) { reload(); setTick((n) => n + 1); }
  };
  return (
    <>
      {plan.pages.length > 0 && view === "flat" && (
        <div className="fm-flat" data-testid="flatplan" aria-label="Pages in print order">
          {spreads(plan.pages).map((pair) => (
            <div className="fm-spread" key={pair[0]!.id}>
              {pair.map((p) => {
                const ck = pageCheck(press, p.no), problem = pageProblem(p);
                return (
                  <PageThumb key={`${p.id}:${p.thumb?.url ?? ""}`} no={p.no} section={p.section} fill={fillWords(p.fill_pct)} chip={statusChip(p, ck)} selected={p.id === page?.id}
                    src={p.thumb?.url} sketch={<Sketch s={p.sketch} />} tag={problem?.words} tagTone={problem?.tone}
                    note={!p.thumb ? "Layout sketch. The picture comes with the PDF." : p.thumb.stale ? "Picture from before the last change." : null}
                    onSelect={() => setPick(p.id)} onOpen={() => open(p)} />
                );
              })}
            </div>
          ))}
        </div>
      )}
      {plan.pages.length > 0 && view === "list" && (
        <Table label="Pages" head={["Page", "Section", "Fill", "Status", "Stories", "Problem"]}>
          {plan.pages.map((p) => <TableRow key={p.id} data-testid="page" selected={p.id === page?.id} cells={[
            <button type="button" className="fm-rowlink" onClick={() => setPick(p.id)} onDoubleClick={() => open(p)}>Page {p.no}</button>,
            p.section, fillWords(p.fill_pct), statusChip(p, pageCheck(press, p.no)), p.stories.length, pageProblem(p)?.words ?? "None",
          ]} />)}
        </Table>
      )}
      {page && check && (
        <Panels>
          <Panel title={`Stories on page ${page.no}`} data-testid="panel-stories">
            <Table label="Stories on this page" head={["Headline", "Columns and depth", "Fit"]}>
              {page.stories.map((s) => <TableRow key={s.id} cells={[s.headline, [s.cols ? `${s.cols} col${s.cols === 1 ? "" : "s"}` : "", s.depth_mm ? `${s.depth_mm} mm` : ""].filter(Boolean).join(", ") || "Not measured", s.over ? <Chip tone="error">Text runs over</Chip> : "Fits"]} />)}
            </Table>
            <p className="row wrap">
              <a className="fm-btn" href={editorUrl(o.id, page.id)}>Open in editor</a>
              <Button disabled={busy || !canEdit || page.status === "approved"} onClick={autofit}>Auto-fit page</Button>
            </p>
          </Panel>
          <Panel title={`Print check for page ${page.no}`} data-testid="panel-print">
            {check.rows.length > 0 && <Table label="Print check" head={["Check", "Found", "Result"]}>
              {check.rows.map((r) => <TableRow key={r.name} cells={[r.name, r.found, r.pass ? "Passes" : <Chip tone="error">Fails</Chip>]} />)}
            </Table>}
            {check.note && <p>{check.note}</p>}
            {o.pages.length > 0 && o.status !== "planning" && <PrintExports key={o.id} api={api} edition={o.id} row={press} canMake={c.workEditions} busy={busy} run={run} reload={reload} />}
          </Panel>
          <Panel title="Story tray" data-testid="panel-tray">
            {plan.tray.length === 0 ? <p>No stories are waiting.</p> : (
              <Table label="Unplaced stories" head={["Headline", "Source", "Words", ""]}>
                {plan.tray.slice(0, 8).map((s) => <TableRow key={s.id} cells={[s.headline, s.source, s.words, canEdit ? <a className="fm-rowlink" href={editorUrl(o.id, page.id, s.id)} aria-label={`Place ${s.headline}`}>Place</a> : ""]} />)}
              </Table>
            )}
            {plan.tray_total > 8 && <p>{plan.tray_total - 8} more in the editor's story tray.</p>}
            {(me.role === "owner" || me.role === "editor") && <p className="row wrap"><a className="fm-btn" href="#/sources">Add feed</a><a className="fm-btn" href="#/sources">Upload XML</a></p>}
          </Panel>
        </Panels>
      )}
      <StatusLine data-testid="status-line" items={statusLine(plan, checksFailing(press))} />
    </>
  );
}
