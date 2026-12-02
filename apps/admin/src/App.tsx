import { useCallback, useEffect, useState } from "react";
import { TopBar, useAlertFeed, useAppLinks } from "@epaper/theme/react";
import { formeNav } from "@epaper/theme/forme";
import { FORME } from "./ui-switch";
import { Design } from "./screens/Design";
import type { Api } from "./api";
import type { Me } from "./types";
import { ApiError, plainError } from "./lib/words";
import { parseScreen, ROLE_WORDS, SCREEN_NAMES, screensFor, type Screen } from "./lib/roles";
import { PaperSwitcher } from "./PaperSwitcher";
import { Login } from "./screens/Login";
import { Sources } from "./screens/Sources";
import { Articles } from "./screens/Articles";
import { Editions } from "./screens/Editions";
import { People } from "./screens/People";
import { Connections } from "./screens/Connections";
import { Activity } from "./screens/Activity";
import { Settings } from "./screens/Settings";
import { Preview } from "./screens/Preview";

function StatusLight({ api, ops }: { api: Api; ops: string }) {
  const [ok, setOk] = useState<boolean | null>(null);
  useEffect(() => {
    let live = true;
    const tick = () => api.ready().then((v) => live && setOk(v));
    tick();
    const t = setInterval(tick, 20_000);
    return () => { live = false; clearInterval(t); };
  }, [api]);
  if (ok === null) return <span className="light grey" title="Checking">&nbsp;</span>;
  return ok ? <span className="light green" title="All systems are working" role="img" aria-label="All systems are working" />
    : <a className="light red" href={ops} title="Something is wrong. Open the ops desk." aria-label="Something is wrong. Open the ops desk.">Problem: open the ops desk</a>;
}

export function App({ api }: { api: Api }) {
  const [me, setMe] = useState<Me | null | "loading">("loading");
  const [hash, setHash] = useState(location.hash);

  useEffect(() => { api.me().then(setMe).catch((e) => setMe(e instanceof ApiError && e.status === 401 ? null : null)); }, [api]);
  useEffect(() => { const f = () => setHash(location.hash); addEventListener("hashchange", f); return () => removeEventListener("hashchange", f); }, []);
  const signedOut = useCallback(() => setMe(null), []);
  const links = useAppLinks();
  const owner = typeof me === "object" && me !== null && me.role === "owner";
  const feed = useAlertFeed(links.ops, owner);

  if (me === "loading") return <div className="center">Loading…</div>;
  if (!me) return <div className="ep-app"><TopBar app="admin" links={links} isOwner={false} forme={FORME ? { nav: [] } : null} /><Login api={api} onIn={setMe} /></div>;

  const preview = /^#\/preview\/([\w-]+)$/.exec(hash)?.[1];
  const design = hash === "#/design" && me.role === "owner";
  const screen: Screen = preview ? "editions" : parseScreen(hash, me.role);
  const props = { api, me, onSignedOut: signedOut };
  const logout = async () => { try { await api.logout(); } catch (e) { void plainError(e); } setMe(null); location.hash = ""; };
  return (
    <div className="ep-app">
      <TopBar app="admin" links={links} isOwner={owner} feed={feed} forme={FORME ? { nav: formeNav({ ...links, admin: "" }, design ? "design" : screen, screensFor(me.role).filter((s) => !["editions", "sources", "articles"].includes(s)).map((s) => [s, SCREEN_NAMES[s]])) } : null} user={{ name: me.user?.name || me.user?.email || "You", email: me.user?.email }} onSignOut={logout}>
        <strong data-testid="paper-name">{me.paper.name}</strong>
        {/* the health light is for the desk owner only; on the public address /readyz is closed, so an editor would always see "Problem" */}
        {owner && <StatusLight api={api} ops={links.ops} />}
        <PaperSwitcher api={api} me={me} onSwitched={(m) => setMe(m)} />
        <span className="ep-badge" data-testid="role" title={ROLE_WORDS[me.role]}>{me.role}</span>
      </TopBar>
      <div className={FORME && !design && !preview && screen === "editions" ? "shell wide" : "shell"}>
      {!FORME && <nav className="nav" aria-label="Sections">
        {screensFor(me.role).map((s) => <a key={s} href={`#/${s}`} aria-current={s === screen ? "page" : undefined}>{SCREEN_NAMES[s]}</a>)}
      </nav>}
      {me.role === "viewer" && <div className="flash ok" role="note">You can look around, but not change anything. Ask an owner for more access.</div>}
      <main key={me.paper.slug}>
        {design && <Design />}
        {!design && <>
        {preview && <Preview api={api} id={preview} />}
        {screen === "sources" && <Sources {...props} />}
        {screen === "articles" && <Articles {...props} />}
        {screen === "editions" && !preview && <Editions {...props} open={/^#\/editions\/([\w-]+)$/.exec(hash)?.[1]} />}
        {screen === "people" && <People {...props} />}
        {screen === "connections" && <Connections {...props} />}
        {screen === "activity" && <Activity {...props} />}
        {screen === "settings" && <Settings {...props} />}
        </>}
      </main>
      </div>
    </div>
  );
}
export type ScreenProps = { api: Api; me: Me; onSignedOut: () => void };
