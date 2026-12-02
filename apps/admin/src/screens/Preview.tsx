import { useState } from "react";
import type { Api } from "../api";
import { useLoad } from "../ui";

// The login-only e-paper preview: the pages and tap areas exactly as a reader would get them, before (or after) publishing.

const link = (u: string | null) => (u && /^https?:\/\//i.test(u) ? u : null);

export function Preview({ api, id }: { api: Api; id: string }) {
  const { data, error } = useLoad(() => api.preview(id), [id]);
  const [n, setN] = useState(0);
  const [story, setStory] = useState<{ title: string; url: string | null } | null>(null);
  if (error) return <div className="flash bad" role="alert">{error}</div>;
  if (!data) return <p className="muted">Loading the preview…</p>;
  const page = data.pages[Math.min(n, data.pages.length - 1)];
  const go = (k: number) => { setN(k); setStory(null); };
  const img = page ? (page.images.find((i) => i.w >= 1400) ?? page.images[page.images.length - 1]) : undefined;
  return (
    <>
      <div className="head"><h2>E-paper preview · {data.date}</h2><a className="btn" href={data.edition_id ? `#/editions/${data.edition_id}` : "#/editions"}>Back to the edition</a></div>
      <p className="flash ok" role="note" data-testid="preview-note">
        {data.status === "published" ? "This edition is published: readers can see it." : "Private preview. Only people signed in to this paper can see it; readers cannot until Publish is pressed."}
      </p>
      {!page && <p className="muted">The pages are not built yet.</p>}
      {page && (
        <>
          <div className="row wrap">
            <button onClick={() => go(n - 1)} disabled={n <= 0}>Previous page</button>
            <span data-testid="preview-page">Page {page.no} of {data.pages.length}</span>
            <button onClick={() => go(n + 1)} disabled={n >= data.pages.length - 1}>Next page</button>
          </div>
          {story && (
            <div className="flash ok" role="status" data-testid="preview-story">
              <strong>{story.title}</strong>
              {link(story.url) && <> · <a href={link(story.url)!} target="_blank" rel="noreferrer noopener">Open the original story</a></>}
            </div>
          )}
          <div className="sheet">
            {img && <img src={img.url} width={page.w} height={page.h} alt={`Page ${page.no}`} />}
            {page.zones.flatMap((z) => z.rects.map(([x, y, w, h], i) => (
              <button key={`${z.id}-${i}`} className="zone" data-testid="zone" aria-label={z.title} title={z.title}
                style={{ left: `${x * 100}%`, top: `${y * 100}%`, width: `${w * 100}%`, height: `${h * 100}%` }}
                onClick={() => setStory({ title: z.title, url: z.url })} />
            )))}
          </div>
        </>
      )}
    </>
  );
}
