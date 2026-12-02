import { useEffect, useRef } from "preact/hooks";
import type { Article } from "./lib/article";
import type { Story } from "./lib/stories";
import type { PageInfo } from "./lib/types";

export const SIZES = [16, 18, 20, 22, 25];
/** A crosshead within the story: a short line of its own that ends in no stop. */
const isSubhead = (t: string) => t.length < 48 && !/[.!?…:,;”"'’]$/.test(t);

interface Props {
  story: Story;
  /** null: still being read from the page */
  article: Article | null;
  page(no: number): PageInfo | undefined;
  size: number;
  onSize(step: 1 | -1): void;
  prev: Story | null;
  next: Story | null;
  onStory(s: Story): void;
  onBack(): void;
}

/** One story as plain reading matter: full screen on a phone, beside the page on a desk. */
export function StoryPanel({ story, article, page, size, onSize, prev, next, onStory, onBack }: Props) {
  const body = useRef<HTMLDivElement>(null);
  useEffect(() => { body.current?.scrollTo(0, 0); }, [story.key]);
  const where = story.parts.length > 1 ? `Pages ${[...new Set(story.parts.map((p) => p.page))].join(" and ")}` : `Page ${story.page}`;
  const empty = article && !article.paragraphs.length;
  return (
    <aside class="panel story" data-testid="story-sheet" aria-label="Story">
      <div class="panelbar">
        <button class="fm-btn primary" onClick={onBack}>Back to page</button>
        <span class="grow" />
        <button class="fm-btn" aria-label="Smaller text" disabled={size <= SIZES[0]!} onClick={() => onSize(-1)}>A−</button>
        <button class="fm-btn" aria-label="Larger text" disabled={size >= SIZES.at(-1)!} onClick={() => onSize(1)}>A+</button>
      </div>
      <div class="panelbody" ref={body}>
        <article style={{ fontSize: size }}>
          <p class="where">{where}</p>
          <h2>{story.title}</h2>
          {article?.deck && <p class="deck">{article.deck}</p>}
          {article?.byline && <p class="byline">{/^by /i.test(article.byline) ? article.byline : `By ${article.byline}`}</p>}
          {article?.pictures.map((pic) => {
            const p = page(pic.page), [x, y, w, h] = pic.rect;
            if (!p) return null;
            const src = p.images[1600] ?? p.images[Math.max(...Object.keys(p.images).map(Number))];
            return (
              <figure key={`${pic.page}:${x}:${y}`}>
                <div class="crop" style={{ aspectRatio: `${w * p.image.w} / ${h * p.image.h}` }}>
                  <img src={src} alt={pic.caption || "Photograph from the page"} loading="lazy" style={{ width: `${100 / w}%`, transform: `translate(${-x * 100}%, ${-y * 100}%)` }} />
                </div>
                {(pic.caption || pic.credit) && <figcaption>{pic.caption}{pic.credit && <span class="credit"> {pic.credit}</span>}</figcaption>}
              </figure>
            );
          })}
          {article === null && <p class="quiet" role="status">Reading the story from the page…</p>}
          {article?.paragraphs.map((t, i) => (isSubhead(t) ? <h3 key={i}>{t}</h3> : <p class="text" key={i}>{t}</p>))}
          {empty && <p class="quiet">The text of this story could not be read here.</p>}
          {story.url && <p><a class="fm-btn" data-testid="read-on-site" href={story.url} target="_blank" rel="noopener">Read on the website</a></p>}
        </article>
        <nav class="around" aria-label="Other stories">
          <button class="fm-btn" disabled={!prev} onClick={() => prev && onStory(prev)} title={prev?.title}>Previous story</button>
          <button class="fm-btn" disabled={!next} onClick={() => next && onStory(next)} title={next?.title}>Next story</button>
        </nav>
      </div>
    </aside>
  );
}
