import type { Article, Mapping } from "@epaper/core";

export type Role = "owner" | "editor" | "sub" | "designer" | "viewer";
export interface PaperChoice { slug: string; name: string; lang: string; script: string; role: Role; current: boolean }
export interface Me { paper: { id: string; slug: string; name: string; lang?: string; script?: string }; role: Role; user_id: string | null; user?: { name: string; email: string } | null; papers?: PaperChoice[] }
export interface Health { state: "ok" | "error" | "syncing" | "never" | "idle"; text: string }
export interface SourceRow { origin?: string | null; id: string; name: string; kind: string; config: Record<string, unknown>; mapping: Mapping | null; schedule: string | null; last_sync_at: string | null; health: Health }
export interface Proposal { site: string; kind: string; config: Record<string, unknown>; mapping: Mapping; confidence: number; fields: Record<string, number>; sample: Article[]; notes: string[]; errors: { ref: unknown; reasons: string[] }[] }
export interface TestResult { ok: boolean; count: number; articles: Article[]; errors: { ref: unknown; reasons: string[] }[] }
export interface ArticleRow { id: string; headline: string; section: string; priority: number; url: string; lang: string; source_id: string; published_at: string; hidden: boolean; summary_only?: boolean; data: Partial<Article> & Record<string, unknown> }
export interface EditionRow { id: string; name: string; date: string; status: string; rev: number; origin?: string | null; frozen?: boolean }
export interface PageRow { id: string; no: number; fit_pct: number | null; status: string }
export interface PressInfo { pass: boolean; progress: number; message: string; zip_url: string | null; report_url: string | null; max_ink_pct: number | null; min_ppi: number | null; failed: string[]; stale?: boolean; pages?: { page: number; max_ink_pct: number | null; min_ppi: number | null; rules: { id: string; pass: boolean; detail: string }[] }[] }
export interface ExportRow { id: string; format: string; status: string; url: string | null; press?: PressInfo }
export interface Overview { origin?: string | null; frozen?: boolean; plan_error?: string | null; stories?: { chosen: number; left_out: number } | null; public_now?: { id: string; date: string; frozen: boolean } | null; id: string; date: string; name: string; status: string; pages: PageRow[]; exports: ExportRow[]; reader: { id: string; status: string; version: number; publish_at: string | null } | null }
export interface PaperView { id: string; slug: string; name: string; lang: string; script: string; page_w_mm: number; page_h_mm: number; tz: string; domain: string | null; ai: { configured: boolean; enabled: boolean; switch: boolean; reason: string | null } }
export interface Member { user_id: string; role: Role; name: string; email: string; you: boolean }
export interface KeyRow { id: string; source_id: string | null; label: string; last_used_at: string | null; created_at: string }
export interface HookRow { id: string; url: string; events: string[]; active: boolean }
export interface DeliveryRow { id: string; event: string; status: string; attempts: number; last_error: string | null }
export interface AuditRow { id: string; at: string; who: string; action: string; entity: string; entity_id: string | null }
export interface ImportSource { id: string; name: string; kind: "rss" | "cxml" | "ani"; url: string | null; filename: string | null; credit: string | null; image_base?: string | null; no_photo?: number; health: Health; last_sync_at: string | null; stories: number; summaries_only: number; lang: string | null }
export interface ImportInfo { public_address: boolean; limits: { sources: number; syncs_per_hour: number; stories_per_sync: number; feed_mb: number; xml_mb: number }; used: { sources: number; syncs: number; next_sync_at: string | null }; sources: ImportSource[] }
export interface ImportAdded { id: string; name: string; found: number; summaries_only: number; rejected: number; first_problem: string | null; kind?: "rss" | "cxml" | "ani"; replaced?: boolean; already?: number; no_photo?: number; photo_note?: string | null; over_limit?: number }
export interface PreviewPage { id: string; no: number; w: number; h: number; images: { w: number; url: string }[]; zones: { id: string; title: string; url: string | null; rects: [number, number, number, number][] }[] }
export interface Preview { id: string; date: string; status: string; version: number; edition_id: string | null; pages: PreviewPage[] }
export interface FlatPage { id: string; no: number; section: string; fill_pct: number | null; status: string; rev: number; overset: boolean; overset_pct: number; thumb: { url: string; stale: boolean } | null; sketch: { w: number; h: number; frames: { role: string; x: number; y: number; w: number; h: number }[] } | null; stories: { id: string; headline: string; cols: number | null; depth_mm: number | null; over: boolean }[] }
export interface FlatPlan { edition_id: string; pages: FlatPage[]; placed: number; tray_total: number; tray: { id: string; headline: string; source: string; words: number }[] }
