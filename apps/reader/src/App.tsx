import { useEffect, useMemo, useRef, useState } from "preact/hooks";
import { openStream } from "@epaper/theme";
import { Viewer, type Mark } from "./Viewer";
import { SearchPanel, StoriesPanel, Strip } from "./Panels";
import { SIZES, StoryPanel } from "./StoryPanel";
import { articleFrom, joinArticles, textPageOf, type Article, type PageContent } from "./lib/article";
import { longDate } from "./lib/date";
import { useHeight, useKept, useMedia } from "./lib/hooks";
import { hashFor, parseHash, type Route } from "./lib/route";
import { searchEdition, type Hit } from "./lib/search";
import { editionChanged, eventsUrl, loadConfig, makeSource } from "./lib/source";
import { spreadOf } from "./lib/spread";
import { storiesOf, storyKey, type Story } from "./lib/stories";
import { pageContent } from "./lib/vector";
import type { EditionInfo, EditionSource, PageInfo, ReaderConfig, TextPage, Zone, ZoneSet } from "./lib/types";
import { zoneText, type Rect } from "./lib/zones";

const embed = new URLSearchParams(location.search).get("embed") === "1";

interface Data { ed: EditionInfo; pages: PageInfo[]; zones: Record<number, ZoneSet | undefined>; text: Record<number, TextPage | null | undefined>; content: Record<number, PageContent | null | undefined> }
type Panel = "search" | "stories" | "pages" | null;

async function precache(urls: string[], onDone: (n: number) => void) {
  if (!("serviceWorker" in navigator)) return;
  const reg = await navigator.serviceWorker.ready;
  navigator.serviceWorker.addEventListener("message", (e) => { if (e.data?.type === "edition-cached") onDone(e.data.count); });
  reg.active?.postMessage({ type: "cache-edition", urls });
}

interface Fault { text: string; soft: boolean; missing: boolean }

export function App() {
  const [src, setSrc] = useState<EditionSource | null>(null);
  const [cfg, setCfg] = useState<ReaderConfig | null>(null);
  const [bump, setBump] = useState(0); // counts "the edition changed on the server": reload its pages
  const [data, setData] = useState<Data | null>(null);
  const [dates, setDates] = useState<string[]>([]);
  const [fault, setFault] = useState<Fault | null>(null);
  const [route, setRoute] = useState(parseHash(location.hash));
  const [panel, setPanel] = useState<Panel>(null);
  const [toast, setToast] = useState("");
  const [q, setQ] = useState("");
  const [marks, setMarks] = useState<Mark[]>([]);
  const [offline, setOffline] = useState(0);
  const [ready, setReady] = useState(false); // the first page picture is on screen: the rest of the edition may be fetched
  const [zoomed, setZoomed] = useState(false);
  const [spreadOn, setSpreadOn] = useKept("reader.spread", false);
  const [stripOn, setStripOn] = useKept("reader.strip", true);
  const [size, setSize] = useKept("reader.text", 18);
  const phone = useMedia("(max-width: 699px), (pointer: coarse) and (max-height: 500px)");
  const wide = useMedia("(min-width: 1280px) and (orientation: landscape)");
  const [topEl, setTopEl] = useState<HTMLElement | null>(null);
  const [bottomEl, setBottomEl] = useState<HTMLElement | null>(null);
  const topH = useHeight(topEl), bottomH = useHeight(bottomEl);
  const wanted = useRef(new Set<string>()); // what was already asked for
  const pushed = useRef(false); // the open story added a step to the browser's history
  const dataRef = useRef<Data | null>(null);
  dataRef.current = data;

  useEffect(() => {
    const h = () => { const r = parseHash(location.hash); if (!r.story) pushed.current = false; setRoute(r); setMarks([]); };
    addEventListener("hashchange", h);
    addEventListener("popstate", h);
    return () => { removeEventListener("hashchange", h); removeEventListener("popstate", h); };
  }, []);
  const write = (r: Route, push = false) => { history[push ? "pushState" : "replaceState"](null, "", hashFor(r)); setRoute(r); };

  useEffect(() => { loadConfig().then((c) => { setCfg(c); setSrc(makeSource(c)); }).catch((e) => setFault({ text: String(e.message ?? e), soft: !!e.friendly, missing: false })); }, []);

  // The open edition refreshes by itself when it is re-exported, corrected or published again: the server tells us
  // (public live stream), and if that is blocked (or there is none) we look every 15 s.
  useEffect(() => {
    if (!src || !cfg || embed) return;
    let dead = false;
    let told: EditionInfo | null = null; // the change already acted on, while the fresh pages are still on their way
    const check = async () => {
      try {
        const now = await src.edition(route.date);
        const cur = told ?? dataRef.current?.ed;
        if (!dead && cur && editionChanged(cur, now)) { told = now; setBump((n) => n + 1); setToast("This edition was updated. The pages are fresh."); }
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
    setFault(null);
    (async () => {
      try {
        const ed = await src.edition(route.date);
        const pages = await src.pages(ed);
        if (dead) return;
        wanted.current.clear();
        setData({ ed, pages, zones: {}, text: {}, content: {} });
      } catch (e: any) { if (!dead) setFault({ text: String(e.message ?? e), soft: !!e.friendly, missing: !!e.missing }); }
    })();
    return () => { dead = true; };
  }, [src, route.date, bump]);
  // the other dates, for the date picker; only after the first page is in
  useEffect(() => { if (src && ready && !embed) src.dates().then(setDates).catch(() => undefined); }, [src, ready, bump]);

  const total = data?.pages.length ?? 0;
  const asked = data ? Math.min(Math.max(route.page, 1), total || 1) : 1;
  const spread = spreadOn && wide;
  const shownNos = spread ? spreadOf(asked, total) : [asked];
  const pageNo = shownNos[0]!;
  const shownKey = shownNos.join();

  /** Fetch something about a page once, and put it into the edition we hold. */
  const once = <K extends "zones" | "text" | "content">(ed: EditionInfo, p: PageInfo, what: K, get: () => Promise<Data[K][number]>, none: Data[K][number]) => {
    const key = `${what}:${ed.id}:${ed.version ?? 0}:${ed.date}:${p.id}`;
    if (wanted.current.has(key)) return;
    wanted.current.add(key);
    const put = (v: Data[K][number]) => setData((d) => (d && d.ed.id === ed.id ? { ...d, [what]: { ...d[what], [p.no]: v } } : d));
    get().then(put, () => { wanted.current.delete(key); put(none); });
  };
  const fetchPage = (p: PageInfo) => {
    if (!src || !data) return;
    once(data.ed, p, "zones", () => src.zones(p), undefined);
    once(data.ed, p, "text", () => src.text(p), null);
  };
  const fetchContent = (p: PageInfo) => { if (data && p.vectorUrl) once(data.ed, p, "content", () => pageContent(p.vectorUrl!), null); };

  // the pages being read come first
  useEffect(() => { if (!embed) for (const n of shownNos) { const p = data?.pages[n - 1]; if (p) fetchPage(p); } }, [data?.pages, shownKey]);
  // a picture that never arrives must not hold the rest back for ever
  useEffect(() => { if (!data || ready) return; const t = setTimeout(() => setReady(true), 8000); return () => clearTimeout(t); }, [data?.pages, ready]);
  // everything else only once the first page is on screen (or the reader asks for it)
  const needAll = ready || panel === "search" || panel === "stories" || !!route.story;
  useEffect(() => { if (data && needAll && !embed) for (const p of data.pages) fetchPage(p); }, [data?.pages, needAll]);
  useEffect(() => {
    if (!data || !ready) return;
    const pages = data.pages;
    const urls = [...pages.map((p) => p.zonesUrl), ...pages.map((p) => p.textUrl), ...pages.map((p) => p.images[400]), ...pages.map((p) => p.images[1600])].filter(Boolean) as string[];
    // a short head start for the sharp drawing of the page being read
    const t = setTimeout(() => { precache(urls, setOffline).catch(() => {}); }, 2000);
    return () => clearTimeout(t);
  }, [data?.pages, ready]);
  // the pages either side are fetched ahead, so turning is immediate
  useEffect(() => {
    if (!data || !ready) return;
    for (const n of [pageNo - 1, shownNos.at(-1)! + 1]) {
      const p = data.pages[n - 1];
      if (p) for (const w of [400, 1600]) { const u = p.images[w]; if (u) new Image().src = u; }
    }
  }, [data?.pages, ready, shownKey]);

  const stories = useMemo(() => storiesOf(data?.zones ?? {}), [data?.zones]);
  const story = (route.story && stories.find((s) => s.key === route.story)) || null;
  const storyAt = story ? stories.indexOf(story) : -1;
  // the words of the open story, and of every page while searching
  useEffect(() => { if (data && story) for (const part of story.parts) { const p = data.pages[part.page - 1]; if (p) fetchContent(p); } }, [data?.pages, story?.key, story?.parts.length]);
  useEffect(() => { if (data && panel === "search") for (const p of data.pages) fetchContent(p); }, [data?.pages, panel]);

  /** The story as far as its pages have been read; null while the first is still on its way. */
  const article = useMemo((): Article | null => {
    if (!data || !story) return null;
    const parts: Article[] = [];
    for (const part of story.parts) {
      const p = data.pages[part.page - 1]!, c = data.content[part.page], t = data.text[part.page];
      if (p.vectorUrl && c === undefined) { if (part === story.parts[0]) return null; break; }
      const read = c ? articleFrom(c, part.page, part.zone.rects, story.title) : null;
      if (read?.paragraphs.length) parts.push(read);
      else if (t) parts.push({ deck: "", byline: "", paragraphs: zoneText(t, part.zone), pictures: read?.pictures ?? [] });
    }
    return joinArticles(parts);
  }, [data?.content, data?.text, story]);

  const hits = useMemo(() => !data || !q ? [] : searchEdition(data.pages.map((p) => {
    const c = data.content[p.no];
    return { page: p.no, text: c ? textPageOf(c, p.no) : data.text[p.no] ?? null, zones: data.zones[p.no]?.zones ?? [] };
  }), q), [data, q]);
  const reading = panel === "search" && !!data && data.pages.some((p) => p.vectorUrl && data.content[p.no] === undefined);

  const go = (n: number) => {
    if (!data) return;
    const c = Math.min(Math.max(n, 1), total);
    pushed.current = false;
    write({ date: route.date, page: c, story: null }); setMarks([]); setPanel(null);
  };
  const turn = (dir: 1 | -1) => {
    const n = dir > 0 ? shownNos.at(-1)! + 1 : pageNo - 1;
    if (n >= 1 && n <= total) go(n);
  };
  /** Open a story: the page it starts on behind it, its own address in the bar, "back" closes it. */
  const openStory = (s: Story, onPage = s.page) => {
    const push = !route.story;
    if (push) pushed.current = true;
    setMarks([]); setPanel(null);
    write({ date: route.date, page: onPage, story: s.key }, push);
  };
  const closeStory = () => {
    if (!route.story) return;
    if (pushed.current) { pushed.current = false; history.back(); setRoute({ ...route, story: null }); }
    else write({ ...route, story: null });
  };
  /** A tap on bare paper, or Escape: nothing stays open or highlighted. */
  const clear = () => { closeStory(); setMarks([]); setPanel(null); };

  const onZone = (z: Zone, onPage: number) => {
    const key = storyKey(z);
    const s = stories.find((x) => x.key === key) ?? { key, title: z.title, url: z.url ?? null, page: onPage, parts: [{ page: onPage, zone: z }] };
    openStory(s, onPage);
  };
  const onHit = (h: Hit) => {
    if (!data) return;
    // show the whole story the words are in; words outside any story are marked themselves
    const [x, y, w, height] = h.rects[0] ?? [0, 0, 0, 0];
    const zone = (data.zones[h.page]?.zones ?? []).find((z) => (h.zoneId ? z.id === h.zoneId : z.rects.some((r) => x + w / 2 >= r[0] && x + w / 2 <= r[0] + r[2] && y + height / 2 >= r[1] && y + height / 2 <= r[1] + r[3])));
    go(h.page);
    setMarks(((zone?.rects ?? h.rects) as Rect[]).map((rect) => ({ page: h.page, rect })));
  };

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if (e.key === "Escape") return clear();
      if (["INPUT", "SELECT"].includes((e.target as HTMLElement)?.tagName)) return;
      if (e.key === "ArrowRight") turn(1);
      if (e.key === "ArrowLeft") turn(-1);
    };
    addEventListener("keydown", k);
    return () => removeEventListener("keydown", k);
  });
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(""), 4000); return () => clearTimeout(t); }, [toast]);
  useEffect(() => { if (data) document.title = story ? `${story.title} · ${data.ed.paper}` : `${data.ed.paper} · ${longDate(data.ed.date)}`; }, [data?.ed.paper, data?.ed.date, story?.title]);

  const share = async () => {
    if (!data) return;
    const url = location.origin + location.pathname + location.search + hashFor({ date: data.ed.date, page: pageNo, story: route.story });
    const title = story ? story.title : `${data.ed.paper}, ${longDate(data.ed.date)}, page ${pageNo}`;
    if (navigator.share) { try { await navigator.share({ title, url }); } catch { /* the reader closed the share sheet */ } return; }
    try { await navigator.clipboard.writeText(url); setToast("Link copied."); } catch { setToast(url); }
  };

  if (fault) {
    return (
      <div class="msg" role={fault.soft ? "status" : "alert"}>
        <p>{fault.soft ? fault.text : "Could not load the edition. Check your connection and try again."}</p>
        {fault.missing && <p><a class="fm-btn primary" href="#/latest/1">Open the latest edition</a></p>}
      </div>
    );
  }
  const page = data?.pages[pageNo - 1];
  if (!data || !page) return <div class="msg">Loading…</div>;

  if (embed) {
    const open = () => {
      const url = location.origin + location.pathname + `#/${route.date}/1`;
      if (parent !== window) parent.postMessage({ type: "epaper:open", url }, "*"); else location.href = url;
    };
    const height = () => parent.postMessage({ type: "epaper:height", height: document.documentElement.scrollHeight }, "*");
    return (
      <button class="cover" data-testid="cover" onClick={open} onLoad={height}>
        <img src={data.pages[0]!.images[1600] ?? data.pages[0]!.images[400]} alt={`Front page, ${longDate(data.ed.date)}`} onLoad={height} />
        <span class="cap">{longDate(data.ed.date)} · {total} pages · Open edition</span>
      </button>
    );
  }

  const toggle = (p: Exclude<Panel, null>) => { closeStory(); setMarks([]); setPanel(panel === p ? null : p); };
  const pdfName = `${data.ed.paper.replace(/[^\p{L}\p{N}]+/gu, "-")}_${data.ed.date}_page-${pageNo}.pdf`;
  const pdf = page.pdfUrl ?? page.vectorUrl;
  const saved = offline > 0 && <span class="saved" data-testid="offline-ready">Saved for offline</span>;
  const pageLabel = (n: number) => {
    const s = spread ? spreadOf(n, total) : [n];
    return s.length > 1 ? `Pages ${s[0]}–${s[1]} of ${total}` : `Page ${n} of ${total}`;
  };
  const choices = Array.from({ length: total }, (_, i) => i + 1).filter((n) => !spread || spreadOf(n, total)[0] === n);
  const away = phone && zoomed;
  const showStrip = phone ? panel === "pages" : stripOn;

  return (
    <div class={"app" + (phone ? " phone" : " desk") + (away ? " away" : "")}>
      <header class="top" ref={setTopEl}>
        <div class="masthead">
          <h1 class="title">{data.ed.paper}</h1>
          {dates.length > 1 ? (
            <select class="fm-select date" data-testid="date-picker" aria-label="Edition date" value={data.ed.date}
              onChange={(e) => { const d = (e.target as HTMLSelectElement).value; pushed.current = false; setPanel(null); write({ date: d === dates[0] ? "latest" : d, page: 1, story: null }, true); }}>
              {(dates.includes(data.ed.date) ? dates : [data.ed.date, ...dates]).map((d) => <option key={d} value={d}>{longDate(d)}</option>)}
            </select>
          ) : <time class="date" dateTime={data.ed.date}>{longDate(data.ed.date)}</time>}
        </div>
        <div class="tools">
          <select class="fm-select" data-testid="page-select" aria-label="Page" value={String(pageNo)} onChange={(e) => go(+(e.target as HTMLSelectElement).value)}>
            {choices.map((n) => <option key={n} value={String(n)}>{pageLabel(n)}</option>)}
          </select>
          {!phone && <>
            {wide && <button class="fm-btn" aria-pressed={spreadOn} onClick={() => setSpreadOn(!spreadOn)}>Spread</button>}
            <button class="fm-btn" aria-pressed={stripOn} onClick={() => setStripOn(!stripOn)}>Pages</button>
            <button class="fm-btn" aria-pressed={panel === "stories"} onClick={() => toggle("stories")}>Stories</button>
            <button class="fm-btn" aria-pressed={panel === "search"} onClick={() => toggle("search")}>Search</button>
            <button class="fm-btn" onClick={share}>Share</button>
          </>}
          {pdf && <a class="fm-btn" href={pdf} download={pdfName} aria-label="Download PDF of this page">{phone ? "PDF" : "Download PDF"}</a>}
        </div>
      </header>

      <div class="middle">
        <main>
          <Viewer pages={shownNos.map((n) => data.pages[n - 1]!)} zones={(n) => data.zones[n]?.zones ?? []} marks={marks} open={story?.key ?? null} phone={phone}
            insets={phone ? { top: topH, bottom: bottomH } : NONE}
            onSwipe={turn} onZone={onZone} onEmpty={clear} onShown={() => setReady(true)} onZoomed={setZoomed} />
          {!phone && <>
            <button class="fm-btn edge prev" aria-label="Previous page" disabled={pageNo <= 1} onClick={() => turn(-1)}>‹</button>
            <button class="fm-btn edge next" aria-label="Next page" disabled={shownNos.at(-1)! >= total} onClick={() => turn(1)}>›</button>
          </>}
        </main>
        {story && <StoryPanel story={story} article={article} page={(n) => data.pages[n - 1]} size={size}
          onSize={(d) => setSize(SIZES[Math.min(SIZES.length - 1, Math.max(0, SIZES.indexOf(size) + d))] ?? 18)}
          prev={stories[storyAt - 1] ?? null} next={stories[storyAt + 1] ?? null} onStory={(s) => openStory(s)} onBack={closeStory} />}
        {panel === "search" && <SearchPanel q={q} onQuery={setQ} hits={hits} reading={reading} onHit={onHit} onClose={() => setPanel(null)} />}
        {panel === "stories" && <StoriesPanel stories={stories} pages={data.pages} onStory={(s) => openStory(s)} onClose={() => setPanel(null)} />}
      </div>

      <div class={"pagebar" + (showStrip ? "" : " shut")} style={phone ? { bottom: bottomH } : undefined}>
        <Strip pages={data.pages} current={shownNos} load={ready || panel === "pages"} onPage={go} />
      </div>

      {phone ? (
        <div class="bottom" ref={setBottomEl}>
          <nav aria-label="Reader">
            {(["pages", "stories", "search"] as const).map((p) => <button key={p} class="fm-btn" aria-pressed={panel === p} onClick={() => toggle(p)}>{p[0]!.toUpperCase() + p.slice(1)}</button>)}
            <button class="fm-btn" onClick={share}>Share</button>
          </nav>
          <footer>{saved}<span>Powered by Forme</span></footer>
        </div>
      ) : <footer class="foot">{saved}<span>Powered by Forme</span></footer>}

      {toast && <div class="toast" role="status" data-testid="note">{toast}</div>}
      <div class="sr" data-testid="pageno" aria-live="polite">Page {pageNo} / {total}</div>
    </div>
  );
}
const NONE = { top: 0, bottom: 0 };
