import { useState, type ButtonHTMLAttributes, type ReactNode } from "react";

/* Forme UI components (owner sections A, B, I). Styles live in ../forme.css. Screens import these: no one-off colours or fonts. */

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export type Variant = "secondary" | "primary" | "danger";
export function Button({ variant = "secondary", className, type = "button", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return <button type={type} className={cx("fm-btn", variant !== "secondary" && variant, className)} {...p} />;
}

/** Two-part toggle: one of the two is pressed (cyan). */
export function Toggle<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: readonly [readonly [T, string], readonly [T, string]]; onChange: (v: T) => void }) {
  return (
    <span className="fm-toggle" role="group" aria-label={label}>
      {options.map(([v, words]) => <Button key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{words}</Button>)}
    </span>
  );
}

export type Tone = "plain" | "outline" | "review" | "warn" | "error" | "selected";
export const Chip = ({ tone = "outline", children, ...p }: { tone?: Tone; children: ReactNode; "data-testid"?: string }) => <span className={cx("fm-chip", tone !== "outline" && tone)} {...p}>{children}</span>;

export const Table = ({ head, children, label }: { head: string[]; children: ReactNode; label: string }) => (
  <div className="fm-scroll">
    <table className="fm-table" aria-label={label}>
      <thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>
);
export const TableRow = ({ cells, selected, ...p }: { cells: ReactNode[]; selected?: boolean; "data-testid"?: string }) => <tr aria-selected={selected} {...p}>{cells.map((c, i) => <td key={i}>{c}</td>)}</tr>;

export const Panel = ({ title, children, ...p }: { title: string; children: ReactNode; "data-testid"?: string }) => <section className="fm-panel" aria-label={title} {...p}><h3>{title}</h3>{children}</section>;
export const Panels = ({ children }: { children: ReactNode }) => <div className="fm-panels">{children}</div>;
export const Toolbar = ({ children, label }: { children: ReactNode; label: string }) => <div className="fm-toolbar" role="toolbar" aria-label={label}>{children}</div>;
export const StatusLine = ({ items, ...p }: { items: ReactNode[]; "data-testid"?: string }) => <div className="fm-status" role="status" {...p}>{items.map((x, i) => <span key={i}>{x}</span>)}</div>;
export const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="fm-field">{label}{children}</label>;
export const Message = ({ tone = "info", children, ...p }: { tone?: "info" | "warn" | "error"; children: ReactNode; "data-testid"?: string }) => <div className={cx("fm-message", tone !== "info" && tone)} role={tone === "error" ? "alert" : "status"} {...p}>{children}</div>;

export const Dialog = ({ label, text, children }: { label: string; text: ReactNode; children: ReactNode }) => (
  <div className="fm-scrim" role="presentation">
    <div className="fm-dialog" role="alertdialog" aria-modal="true" aria-label={label}><p>{text}</p><div className="fm-row">{children}</div></div>
  </div>
);

export interface ThumbProps {
  no: number; section: string; fill: string; chip: ReactNode; selected?: boolean; tag?: string | null; tagTone?: "error" | "warn"; note?: string | null;
  /** ~400 px page picture; without one, `sketch` stands in. */
  src?: string | null; sketch?: ReactNode;
  onSelect: () => void; onOpen?: () => void;
}
/** One page on the flatplan: click selects, double-click opens it in the editor. */
export function PageThumb(t: ThumbProps) {
  const [broken, setBroken] = useState(false);
  return (
    <button type="button" className="fm-thumb" data-testid="page" aria-pressed={!!t.selected} aria-label={`Page ${t.no}, ${t.section}, ${t.fill}${t.tag ? `, ${t.tag}` : ""}`} onClick={t.onSelect} onDoubleClick={t.onOpen}>
      <span className="fm-thumb-sheet">
        {t.src && !broken ? <img src={t.src} alt="" loading="lazy" decoding="async" onError={() => setBroken(true)} /> : t.sketch}
        {t.tag && <span className={cx("fm-thumb-tag", t.tagTone === "warn" && "warn")} data-testid="page-problem">{t.tag}</span>}
        {t.note && <span className="fm-thumb-note">{t.note}</span>}
      </span>
      <span className="fm-thumb-line"><strong>Page {t.no}</strong><span>{t.section}</span></span>
      <span className="fm-thumb-line"><span>{t.fill}</span>{t.chip}</span>
    </button>
  );
}

/** The registration mark: a circle with cross hairs running past it. */
export const RegMark = ({ size = 24 }: { size?: number }) => (
  <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={1.8}>
    <circle cx="12" cy="12" r="6.5" /><circle cx="12" cy="12" r="2" fill="currentColor" stroke="none" /><path d="M12 1v22M1 12h22" />
  </svg>
);

export interface NavItem { label: string; href: string; current?: boolean; testid?: string }
/** The sections of the black top bar. `extra` (owner screens) go after the five. */
export function formeNav(links: { admin: string; editor: string; reader: string }, current: string, extra: [string, string][] = []): NavItem[] {
  const sec = (key: string, label: string): NavItem => ({ label, href: `${links.admin}#/${key}`, current: current === key });
  return [
    sec("editions", "Editions"), sec("sources", "Sources"), sec("articles", "Articles"),
    { label: "Editor", href: links.editor, current: current === "editor", testid: "link-editor" },
    { label: "Reader", href: links.reader, current: current === "reader", testid: "link-reader" },
    ...extra.map(([k, l]) => sec(k, l)),
  ];
}
