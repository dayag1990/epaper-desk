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
