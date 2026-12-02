import { useRef, useState } from "react";
import type { ScreenProps } from "../App";
import type { ImportAdded, ImportInfo, ImportSource } from "../types";
import { FlashBar, useAction, useConfirm, useLoad } from "../ui";

// Import stories: add a news feed or upload a ContentXML file, fetch it, then run a new draft edition from it.
// Built from the existing theme classes only (docs/DESIGN.md).

const LANG: Record<string, string> = { en: "English", pa: "Punjabi", ta: "Tamil", hi: "Hindi" };

export const addedWords = (r: ImportAdded) =>
  `Added "${r.name}": ${r.found} stor${r.found === 1 ? "y" : "ies"} found${r.summaries_only ? `, ${r.summaries_only === r.found ? "all" : r.summaries_only} with only a short summary (they will be set as briefs)` : ""}${r.rejected ? `, ${r.rejected} could not be read (${r.first_problem})` : ""}. Press "Sync" to fetch them.`;

/** Which sources an edition is made from unless the editor changes the ticks: those with stories, in one language (the first one's). */
export function defaultPick(sources: ImportSource[]): string[] {
  const ready = sources.filter((s) => s.stories > 0);
  return ready.filter((s) => s.lang === ready[0]!.lang).map((s) => s.id);
}

export function RunEdition({ api, sources }: Pick<ScreenProps, "api"> & { sources: ImportSource[] }) {
  const ready = sources.filter((s) => s.stories > 0);
  const [ticked, setTicked] = useState<string[] | null>(null);
  const { flash, busy, run } = useAction();
  if (!ready.length) return null;
  const pick = (ticked ?? defaultPick(ready)).filter((id) => ready.some((s) => s.id === id));
  const go = async () => {
    const r = await run(() => api.importRun(pick));
    if (r) location.hash = `#/editions/${r.id}`;
  };
  return (
    <div className="card inner" data-testid="run-edition">
      <h3>Run a new edition</h3>
      <p className="muted">A new draft edition is made from the ticked sources. Nothing already published changes.</p>
      {ready.map((s) => (
        <label key={s.id} className="switch">
          <input type="checkbox" checked={pick.includes(s.id)} onChange={(e) => setTicked(e.target.checked ? [...pick, s.id] : pick.filter((x) => x !== s.id))} />
          <span>{s.name} <span className="muted">· {s.stories} stor{s.stories === 1 ? "y" : "ies"}{s.lang ? ` · ${LANG[s.lang] ?? s.lang}` : ""}</span></span>
        </label>
      ))}
      <FlashBar flash={flash} />
      <div className="row wrap"><button className="primary" disabled={busy || !pick.length} onClick={go}>{busy ? "Starting…" : "Run edition"}</button></div>
    </div>
  );
}

export function ImportPanel({ api, info, reload }: Pick<ScreenProps, "api"> & { info: ImportInfo; reload: () => void }) {
  const [url, setUrl] = useState("");
  const [name, setName] = useState("");
  const [credit, setCredit] = useState("");
  const [adding, setAdding] = useState<"feed" | "file" | null>(null);
  const file = useRef<HTMLInputElement>(null);
  const { flash, setFlash, busy, run } = useAction();
  const { ask, node } = useConfirm();
  const l = info.limits;
  const addFeed = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdding("feed");
    const r = await run(() => api.addFeed({ url: url.trim(), name: name.trim() || undefined, credit: credit.trim() || undefined }), addedWords);
    setAdding(null);
    if (r) { setUrl(""); setName(""); setCredit(""); reload(); }
  };
  const upload = async (f: File | undefined) => {
    if (!f) return;
    if (f.size > l.xml_mb * 1024 * 1024) { setFlash({ kind: "bad", text: `That file is bigger than ${l.xml_mb} MB, which is the limit for XML.` }); return; }
    setAdding("file");
    const r = await run(() => api.uploadXml(f, f.name), addedWords);
    setAdding(null);
    if (file.current) file.current.value = "";
    if (r) reload();
  };
  return (
    <section className="card" aria-label="Import stories" data-testid="import">
      <h3>Import stories</h3>
      <p className="muted">Only add feeds and files your paper owns or has permission to use. Up to {l.sources} sources, {l.syncs_per_hour} fetches an hour, {l.stories_per_sync} stories a fetch.</p>
      <form onSubmit={addFeed} aria-label="Add a news feed">
        <div className="row wrap">
          <label className="grow">News feed address (RSS or Atom)<input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://newspaper.example/feed" required inputMode="url" /></label>
          <label className="grow">Name (optional)<input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} /></label>
          <label className="grow">Credit line (optional, printed with each story)<input value={credit} onChange={(e) => setCredit(e.target.value)} maxLength={120} placeholder="Global Voices, CC BY 3.0" /></label>
        </div>
        <div className="row wrap"><button className="primary" disabled={busy}>{adding === "feed" ? "Reading the feed…" : "Add feed"}</button></div>
      </form>
      <label>Or upload a ContentXML / BlinkCMS file (up to {l.xml_mb} MB)
        <input ref={file} type="file" accept=".xml,.cxml,text/xml,application/xml" disabled={busy} onChange={(e) => void upload(e.target.files?.[0])} />
      </label>
      {adding === "file" && <p className="muted" role="status">Reading the file…</p>}
      <FlashBar flash={flash} />
      <ul className="list">
        {info.sources.map((s) => (
          <li key={s.id} className="card" data-testid="import-source">
            <div className="row between wrap"><strong>{s.name}</strong><span className="muted">{s.kind === "rss" ? "Feed" : "XML file"}</span></div>
            <p className="muted wrapany">{s.url ?? s.filename}{s.credit ? ` · ${s.credit}` : ""}</p>
            <p className={`health ${s.health.state}`} role="status">{s.health.text}</p>
            {s.stories > 0 && <p className="muted">{s.stories} stor{s.stories === 1 ? "y" : "ies"} in Articles{s.summaries_only ? `, ${s.summaries_only} with a summary only` : ""}.</p>}
            <div className="row wrap">
              <button disabled={busy || s.health.state === "syncing"} onClick={async () => { await run(() => api.importSync(s.id), (r) => `Fetching started (${r.syncs_used} of ${r.syncs_per_hour} this hour).`); reload(); }}>{s.health.state === "syncing" ? "Fetching…" : "Sync"}</button>
              <button className="danger" disabled={busy} onClick={async () => { if (await ask(`Remove "${s.name}"? Its stories stay, but nothing new will be fetched.`, "Remove source")) { if (await run(() => api.importRemove(s.id), "Removed.")) reload(); } }}>Remove</button>
            </div>
          </li>
        ))}
      </ul>
      {info.used.next_sync_at && <p className="muted">All fetches for this hour are used. The next one is possible after {info.used.next_sync_at.slice(11, 16)} UTC.</p>}
      <RunEdition api={api} sources={info.sources} />
      {node}
    </section>
  );
}

/** Loads the import state and keeps looking while something is being fetched. */
export function useImports(api: ScreenProps["api"], on: boolean) {
  const [syncing, setSyncing] = useState(false);
  return useLoad(async () => {
    if (!on) return null;
    const info = await api.imports();
    setSyncing(info.sources.some((s) => s.health.state === "syncing"));
    return info;
  }, [on], syncing);
}
