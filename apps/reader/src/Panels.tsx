import type { ComponentChildren } from "preact";
import type { Hit } from "./lib/search";
import type { Story } from "./lib/stories";
import type { PageInfo } from "./lib/types";

export function Panel({ name, label, onClose, top, children }: { name: string; label: string; onClose(): void; top?: ComponentChildren; children: ComponentChildren }) {
  return (
    <aside class={`panel ${name}`} aria-label={label} data-testid={`${name}-panel`}>
      <div class="panelbar">
        <h2>{label}</h2>
        <span class="grow" />
        <button class="fm-btn" onClick={onClose}>Close</button>
      </div>
      {top}
      <div class="panelbody">{children}</div>
    </aside>
  );
}

export function SearchPanel({ q, onQuery, hits, reading, onHit, onClose }: { q: string; onQuery(q: string): void; hits: Hit[]; reading: boolean; onHit(h: Hit): void; onClose(): void }) {
  return (
    <Panel name="search" label="Search" onClose={onClose}
      top={<div class="query"><input class="fm-input" type="search" placeholder="Search this edition" aria-label="Search this edition" value={q} autoFocus onInput={(e) => onQuery((e.target as HTMLInputElement).value)} /></div>}>
      <ul class="rows" data-testid="hits">
        {hits.map((h, i) => (
          <li key={i}><button onClick={() => onHit(h)}><b>Page {h.page}</b><span>{h.snippet}</span></button></li>
        ))}
      </ul>
      {reading && <p class="quiet" role="status">Reading the pages…</p>}
      {!reading && q.trim().length > 1 && hits.length === 0 && <p class="quiet">No matches in this edition.</p>}
    </Panel>
  );
}

/** Every story of the edition under its page. */
export function StoriesPanel({ stories, pages, onStory, onClose }: { stories: Story[]; pages: PageInfo[]; onStory(s: Story): void; onClose(): void }) {
  return (
    <Panel name="stories" label="Stories" onClose={onClose}>
      {pages.map((p) => {
        const mine = stories.filter((s) => s.page === p.no);
        if (!mine.length) return null;
        return (
          <section key={p.no}>
            <h3>Page {p.no}{p.section ? ` · ${p.section}` : ""}</h3>
            <ul class="rows">{mine.map((s) => <li key={s.key}><button onClick={() => onStory(s)}><span>{s.title}</span></button></li>)}</ul>
          </section>
        );
      })}
      {!stories.length && <p class="quiet" role="status">No stories to list yet.</p>}
    </Panel>
  );
}

/** Small pictures of the pages: a bar under the page on a desk, a sheet from the bottom on a phone. */
export function Strip({ pages, current, load, onPage }: { pages: PageInfo[]; current: number[]; load: boolean; onPage(n: number): void }) {
  return (
    <nav class="strip" aria-label="Pages" data-testid="strip">
      {pages.map((p) => (
        <button key={p.no} class={current.includes(p.no) ? "on" : ""} aria-label={`Page ${p.no}`} aria-current={p.no === current[0]} onClick={() => onPage(p.no)}>
          <img loading="lazy" src={load ? p.images[400] : undefined} alt="" draggable={false} style={{ aspectRatio: `${p.image.w} / ${p.image.h}` }} />
          <span>{p.no}{p.section ? ` · ${p.section}` : ""}</span>
        </button>
      ))}
    </nav>
  );
}
