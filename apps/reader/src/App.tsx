import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { openStream } from "@epaper/theme";
import { Viewer } from "./Viewer";
import { searchEdition, type Hit } from "./lib/search";
import { editionChanged, eventsUrl, loadConfig, makeSource } from "./lib/source";
import type { EditionInfo, EditionSource, PageInfo, ReaderConfig, TextPage, Zone, ZoneSet } from "./lib/types";
import type { Rect } from "./lib/zones";
import { longDate } from "./lib/date";
import { zoneText } from "./lib/zones";

const embed = new URLSearchParams(location.search).get("embed") === "1";
const parseHash = () => {
  const m = /^#\/([^/]+)\/(\d+)/.exec(location.hash);
  return { date: m ? m[1] : "latest", page: m ? +m[2] : 1 };
};

interface Data { ed: EditionInfo; pages: PageInfo[]; zones: Record<number, ZoneSet | undefined>; text: Record<number, TextPage | null | undefined> }

async function precache(urls: string[], onDone: (n: number) => void) {
  if (!("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.ready;
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.type === "edition-cached") onDone(e.data.count); });
  reg.active?.postMessage({ type: "cache-edition", urls });
}

export function App() {
  const [src, setSrc] = useState<EditionSource | null>(null);
  const [cfg, setCfg] = useState<ReaderConfig | null>(null);
  const [bump, setBump] = useState(0); // counts "the edition changed on the server": reload its pages
  const [data, setData] = useState<Data | null>(null);
  const [err, setErr] = useState("");
  const [soft, setSoft] = useState(false); // true: show the message as plain words, not as a fault
  const [route, setRoute] = useState(parseHash());
  const [sheet, setSheet] = useState<{ zone: Zone; lines: string[] } | null>(null);
  const [note, setNote] = useState(""); // plain notices (not "Opening: ...")
  const [q, setQ] = useState("");
  const [searchOpen, setSearchOpen] = useState(false);
  const [marks, setMarks] = useState<Rect[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [offline, setOffline] = useState(0);
  const [ready, setReady] = useState(false); // the first page picture is on screen: the rest of the edition may be fetched
  const wanted = useRef(new Set<string>()); // pages whose zones and text were asked for
  const dataRef = useRef<Data | null>(null);
  dataRef.current = data;

  useEffect(() => {
    const h = () => { setRoute(parseHash()); setSheet(null); setMarks([]); };
    addEventListener("hashchange", h);
    return () => removeEventListener("hashchange", h);
  }, []);

  useEffect(() => { loadConfig().then((c) => { setCfg(c); setSrc(makeSource(c)); }).catch((e) => { setSoft(!!e.friendly); setErr(String(e.message ?? e)); }); }, []);

  // The open edition refreshes by itself when it is re-exported, corrected or published again: the server tells us
  // (public live stream), and if that is blocked (or there is none) we look every 15 s.
  useEffect(() => {
    if (!src || !cfg || embed) return;
    let dead = false;
    const check = async () => {
      try {
        const now = await src.edition(route.date);
        const cur = dataRef.current?.ed;
        if (!dead && cur && editionChanged(cur, now)) { setBump((n) => n + 1); setNote("This edition was updated. The pages are fresh."); }
      } catch { /* a failed look is not an error: the next one tries again */ }
    };
    const pollMs = Number(new URLSearchParams(location.search).get("poll")) || cfg.pollMs || 15_000;
    const url = eventsUrl(cfg);
    if (!url) { const t = setInterval(check, pollMs); return () => { dead = true; clearInterval(t); }; }
    const s = openStream({ url, pollMs, poll: check, on: { "edition.published": check, "edition.updated": check, resync: check } });
    return () => { dead = true; s.close(); };
  }, [src, cfg, route.date]);

  // load the edition once per date
  useEffect(() => {
    if (!src) return;
    let dead = false;
    (async () => {
      try {
        const ed = await src.edition(route.date);
        const pages = await src.pages(ed);
        if (dead) return;
        wanted.current.clear();
        setData({ ed, pages, zones: {}, text: {} });
      } catch (e: any) { if (!dead) { setSoft(!!e.friendly); setErr(String(e.message ?? e)); } }
    })();
    return () => { dead = true; };
  }, [src, route.date, bump]);

  const pageNo = data ? Math.min(Math.max(route.page, 1), data.pages.length || 1) : 1;

  // zones and text of one page (small json): needed to tap a story and to search
  const fetchPage = (ed: EditionInfo, p: PageInfo) => {
    const key = `${ed.id}:${ed.version ?? 0}:${ed.date}:${p.id}`;
    if (!src || wanted.current.has(key)) return;
    wanted.current.add(key);
    Promise.all([src.zones(p).catch(() => undefined), src.text(p).catch(() => null)]).then(([z, t]) => {
      if (!z) wanted.current.delete(key); // ask again next time
      setData((d) => d && d.ed.id === ed.id ? { ...d, zones: { ...d.zones, [p.no]: z }, text: { ...d.text, [p.no]: t } } : d);
    });
  };
  // the page being read comes first
  useEffect(() => { const p = data?.pages[pageNo - 1]; if (data && p && !embed) fetchPage(data.ed, p); }, [data?.pages, pageNo]);
  // a picture that never arrives must not hold the rest back for ever
  useEffect(() => { if (!data || ready) return; const t = setTimeout(() => setReady(true), 8000); return () => clearTimeout(t); }, [data?.pages, ready]);
  // everything else only once the first page is on screen, so it never competes with it
  useEffect(() => {
    if (!data || !(ready || searchOpen) || embed) return;
    for (const p of data.pages) fetchPage(data.ed, p);
  }, [data?.pages, ready, searchOpen]);
  useEffect(() => {
    if (!data || !ready) return;
    const pages = data.pages;
    const urls = [...pages.map((p) => p.zonesUrl), ...pages.map((p) => p.textUrl), ...pages.map((p) => p.images[400]), ...pages.map((p) => p.images[1600])].filter(Boolean) as string[];
    // a short head start for the sharp layer of the page being read
    const t = setTimeout(() => { precache(urls, setOffline).catch(() => {}); }, embed ? 0 : 2000);
    return () => clearTimeout(t);
  }, [data?.pages, ready]);
  const go = (n: number) => {
    if (!data) return;
    const c = Math.min(Math.max(n, 1), data.pages.length);
    history.replaceState(null, "", `#/${route.date}/${c}`);
    setRoute({ date: route.date, page: c }); setSheet(null); setMarks([]);
  };
  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT") return;
      if (e.key === "ArrowRight") go(pageNo + 1);
      if (e.key === "ArrowLeft") go(pageNo - 1);
      if (e.key === "Escape") closeStory();
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  });

  const page = data?.pages[pageNo - 1];
  const zones = (page && data?.zones[page.no]?.zones) || [];

  const hits = useMemo(() => !data || !q ? [] : searchEdition(data.pages.map((p) => ({ page: p.no, text: data.text[p.no] ?? null, zones: data.zones[p.no]?.zones ?? [] })), q), [data, q]);

  // a tap opens the story here; the story is highlighted only while it is open
  const onZone = (z: Zone) => {
    const t = page ? data?.text[page.no] : null;
    setMarks([]); setSheet({ zone: z, lines: t ? zoneText(t, z) : [] });
  };
  const closeStory = () => { setSheet(null); setMarks([]); };
  useEffect(() => { if (!note) return; const t = setTimeout(() => setNote(""), 4000); return () => clearTimeout(t); }, [note]);

  useEffect(() => { if (data) document.title = `${data.ed.paper} · ${longDate(data.ed.date)}`; }, [data?.ed.paper, data?.ed.date]);

  if (err && soft) return <div class="msg" role="status">{err}</div>;
  if (err) return <div class="msg" role="alert">Could not load the edition. Check your connection and try again.</div>;
  if (!data || !page) return <div class="msg">Loading…</div>;

  if (embed) {
    const open = () => {
      const url = location.origin + location.pathname + `#/${route.date}/1`;
      if (parent !== window) parent.postMessage({ type: "epaper:open", url }, "*"); else location.href = url;
    };
    return (
      <button class="cover" data-testid="cover" onClick={open}
        onLoad={() => parent.postMessage({ type: "epaper:height", height: document.documentElement.scrollHeight }, "*")}>
        <img src={data.pages[0].images[1600] ?? data.pages[0].images[400]} alt={`Front page, ${longDate(data.ed.date)}`}
          onLoad={() => parent.postMessage({ type: "epaper:height", height: document.documentElement.scrollHeight }, "*")} />
        <span class="cap">{longDate(data.ed.date)} · {data.pages.length} pages · Open edition</span>
      </button>
    );
  }

  return (
    <div class="app">
      <header>
        <div class="masthead">
          <h1 class="title">{data.ed.paper}</h1>
          <time class="date" dateTime={data.ed.date}>{longDate(data.ed.date)}</time>
        </div>
        <div class="tools">
        <button class="ep-btn" aria-pressed={showAll} onClick={() => setShowAll(!showAll)} title="Show tappable stories">Stories</button>
        <button class="ep-btn" onClick={() => setSearchOpen(!searchOpen)} aria-label="Search">Search</button>
        {page.pdfUrl && <a class="ep-btn" href={page.pdfUrl} target="_blank" rel="noopener">PDF</a>}
        {offline > 0 && <span class="badge" data-testid="offline-ready" title="Saved for offline">Offline ready</span>}
        </div>
      </header>
      {searchOpen && (
        <div class="search">
          <input type="search" placeholder="Search this edition" value={q} autoFocus
            onInput={(e) => setQ((e.target as HTMLInputElement).value)} />
          <ul data-testid="hits">
            {hits.map((h: Hit, i) => (
              <li key={i}><button onClick={() => { history.replaceState(null, "", `#/${route.date}/${h.page}`); setRoute({ date: route.date, page: h.page }); setMarks(h.rects); setSheet(null); }}>
                <b>p.{h.page}</b> {h.snippet}</button></li>
            ))}
            {q.length > 1 && hits.length === 0 && <li class="none">No matches</li>}
          </ul>
        </div>
      )}
      <main>
        <Viewer page={page} zones={zones} marks={marks} showAll={showAll} open={sheet?.zone.id ?? null}
          onSwipe={(d) => go(pageNo + d)} onZone={onZone} onEmpty={closeStory} onShown={() => setReady(true)} />
        <button class="ep-btn nav prev" aria-label="Previous page" disabled={pageNo <= 1} onClick={() => go(pageNo - 1)}>‹</button>
        <button class="ep-btn nav next" aria-label="Next page" disabled={pageNo >= data.pages.length} onClick={() => go(pageNo + 1)}>›</button>
        {note && <div class="toast note" role="status" data-testid="note">{note}</div>}
        {sheet && (
          <aside class="story" data-testid="story-sheet">
            <button class="ep-btn x" aria-label="Close" onClick={closeStory}>×</button>
            <h2>{sheet.zone.title}</h2>
            {sheet.zone.url && <p><a data-testid="read-on-site" href={sheet.zone.url} target="_blank" rel="noopener">Read on the website</a></p>}
            {sheet.lines.length ? sheet.lines.map((l, i) => <p key={i}>{l}</p>) : !sheet.zone.url && <p class="none">No text available for this story.</p>}
          </aside>
        )}
      </main>
      <nav class="strip" aria-label="Pages" data-testid="strip">
        {data.pages.map((p) => (
          <button key={p.no} class={p.no === pageNo ? "on" : ""} aria-label={`Page ${p.no}`} aria-current={p.no === pageNo} onClick={() => go(p.no)}>
            <img loading="lazy" src={ready ? p.images[400] : undefined} alt="" draggable={false} /><i>{p.no}</i>
          </button>
        ))}
      </nav>
      <div class="pageno" data-testid="pageno" aria-live="polite">Page {pageNo} / {data.pages.length}</div>
    </div>
  );
}
