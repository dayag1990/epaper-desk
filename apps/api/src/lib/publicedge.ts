import type { FastifyRequest } from "fastify";

// Both headers are SET by the front door (Caddy) on the public domains, replacing whatever the caller sent.
// Without them (localhost) nothing changes.
export function publicPapers(req: FastifyRequest): string[] | null {
  const v = req.headers["x-public-papers"];
  return typeof v === "string" && v.trim() ? v.split(",").map((s) => s.trim()).filter(Boolean) : null;
}
/** Demo story links point at the stand-in news site on this server; give them the public reader address instead. */
export function publicUrl<T extends string | null | undefined>(req: FastifyRequest, url: T): T | string {
  const origin = req.headers["x-public-origin"];
  if (!url || typeof origin !== "string" || !origin.startsWith("https://")) return url;
  return url.replace(/^http:\/\/(localhost|127\.0\.0\.1):8102\//, `${origin.replace(/\/$/, "")}/`);
}

/**
 * Defence in depth behind the front door's own list (caddy/Caddyfile @serveronly): on a public name these are never changed,
 * whatever reaches the api. `route` is the matched route pattern, so spelling tricks in the address change nothing.
 * Editors add feeds and files through /v1/import only, which has its own checks.
 */
const SERVER_ONLY = /^\/v1\/(?:(?:sources|jobs|members|webhooks|ingest)(?:\/|$)|admin\/(?:members|keys|webhooks|sources|paper|ai)(?:\/|$))/;
export function serverOnly(req: FastifyRequest): boolean {
  if (!publicPapers(req) || ["GET", "HEAD", "OPTIONS"].includes(req.method)) return false;
  return SERVER_ONLY.test(req.routeOptions?.url ?? req.url.split("?")[0]!);
}
export const SERVER_ONLY_BODY = { code: "server_only", message: "This is switched off on the public address. Ask the desk owner to do it.", details: {} };
