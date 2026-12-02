import { lookup as dnsLookup } from "node:dns/promises";
import http from "node:http";
import https from "node:https";
import { isIP } from "node:net";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { FetchError, USER_AGENT, type FetchResult, type Fetcher } from "./fetcher.js";

// The guarded way out. Everything an editor can point us at (a feed address, a picture inside a feed) goes through here:
// http/https only, the address is checked AFTER the name is resolved and again on every redirect, and the connection is
// made to the very address that was checked (the name is never resolved a second time), so DNS rebinding cannot help.

export const LIMITS = {
  feedBytes: 5 * 1024 * 1024,
  xmlBytes: 10 * 1024 * 1024,
  imageBytes: 8 * 1024 * 1024,
  storiesPerSync: 50,
  sourcesPerPaper: 10,
  syncsPerHour: 6,
  redirects: 3,
  timeoutMs: 10_000,
} as const;

/** TESTS ONLY. A comma list of exact "host:port" pairs that may be reached although they are private. Empty by default; never set on the live server. */
export const TEST_ALLOW_ENV = "IMPORT_TEST_ALLOW_PRIVATE_HOSTS";
export const testAllowList = (env: NodeJS.ProcessEnv = process.env): string[] => (env[TEST_ALLOW_ENV] ?? "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);

// ---- address rules -----------------------------------------------------------------

function v4Number(ip: string): number {
  return ip.split(".").reduce((n, p) => n * 256 + Number(p), 0);
}
const V4_BLOCKED: [string, number][] = [
  ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12],
  ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24],
  ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4], ["168.63.129.16", 32],
];
function v4Blocked(ip: string): boolean {
  const n = v4Number(ip);
  return V4_BLOCKED.some(([base, bits]) => Math.floor(n / 2 ** (32 - bits)) === Math.floor(v4Number(base) / 2 ** (32 - bits)));
}

/** The eight 16-bit groups of an IPv6 address (which must already be valid). */
function v6Groups(ip: string): number[] {
  let s = ip.split("%")[0]!.toLowerCase();
  const dotted = /(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (dotted) {
    const n = v4Number(dotted[1]!);
    s = s.slice(0, -dotted[1]!.length) + Math.floor(n / 65536).toString(16) + ":" + (n % 65536).toString(16);
  }
  const [head, tail] = s.split("::") as [string, string | undefined];
  const h = head ? head.split(":") : [];
  const t = tail ? tail.split(":") : [];
  const fill = tail === undefined ? 0 : 8 - h.length - t.length;
  return [...h, ...new Array<string>(fill).fill("0"), ...t].map((x) => parseInt(x || "0", 16));
}
const embeddedV4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;

/** True when we must not connect to this IP address. Anything that is not clearly a public address is refused. */
export function isBlockedAddress(address: string): boolean {
  const ip = address.replace(/^\[|\]$/g, "").split("%")[0]!;
  const fam = isIP(ip);
  if (fam === 4) return v4Blocked(ip);
  if (fam !== 6) return true;
  const g = v6Groups(ip);
  const zero = (from: number, to: number) => g.slice(from, to).every((x) => x === 0);
  // IPv4 written as IPv6: ::ffff:a.b.c.d and the NAT64 prefix 64:ff9b::/96 are judged by the IPv4 address inside
  if (zero(0, 5) && g[5] === 0xffff) return v4Blocked(embeddedV4(g[6]!, g[7]!));
  if (g[0] === 0x64 && g[1] === 0xff9b && zero(2, 6)) return v4Blocked(embeddedV4(g[6]!, g[7]!));
  // only global unicast (2000::/3) is public; ::, ::1, ULA fc00::/7 (with fd00:ec2::254), link-local fe80::/10, multicast ... all fall outside it
  if ((g[0]! & 0xe000) !== 0x2000) return true;
  if (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0x0db8)) return true; // Teredo, documentation
  if (g[0] === 0x2002) return v4Blocked(embeddedV4(g[1]!, g[2]!)); // 6to4
  return false;
}

const BLOCKED_NAME = /(^|\.)(localhost|local|internal|intranet|lan|home\.arpa)\.?$/i;

export interface Resolved { address: string; family: number }
export type Resolver = (host: string) => Promise<Resolved[]>;
const systemResolver: Resolver = (host) => dnsLookup(host, { all: true, verbatim: true });

export interface TransportRequest { url: URL; addresses: Resolved[]; headers: Record<string, string>; signal: AbortSignal }
export interface TransportResponse { status: number; headers: Record<string, string | string[] | undefined>; body: AsyncIterable<Uint8Array>; close(): void }
export type Transport = (r: TransportRequest) => Promise<TransportResponse>;

/** The real connection. `lookup` hands back only the addresses that were just checked. */
export const nodeTransport: Transport = ({ url, addresses, headers, signal }) =>
  new Promise((resolve, reject) => {
    const mod = url.protocol === "https:" ? https : http;
    const host = url.hostname.replace(/^\[|\]$/g, "");
    const req = mod.request(
      {
        protocol: url.protocol, host, port: url.port || (url.protocol === "https:" ? 443 : 80), path: url.pathname + url.search,
        method: "GET", headers, signal, agent: false,
        lookup: (_h: string, o: any, cb: any) => (o?.all ? cb(null, addresses) : cb(null, addresses[0]!.address, addresses[0]!.family)),
      },
      (res) => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: res, close: () => res.destroy() }),
    );
    req.on("error", reject);
    req.end();
  });

export interface SafeDeps { resolve?: Resolver; transport?: Transport; allow?: string[] }
export interface SafeOptions extends SafeDeps {
  maxBytes?: number;
  timeoutMs?: number;
  maxRedirects?: number;
  accept?: string;
  userAgent?: string;
  /** what is being fetched, for the message ("feed", "picture") */
  what?: string;
}
export interface SafeResult { url: string; status: number; contentType: string; body: Buffer }

const BLOCKED_WORDS = "That address points inside a private network (or at this server itself), so we will not fetch it. Use the public web address.";

/** Is this a web address we may ask for at all? Throws a plain-words FetchError. */
export function parseWebUrl(raw: string): URL {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    throw new FetchError("bad_url", `"${raw.slice(0, 200)}" is not a web address we can read. It must start with http:// or https://.`, raw);
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new FetchError("bad_url", "Only addresses that start with http:// or https:// can be read.", raw);
  if (u.username || u.password) throw new FetchError("bad_url", "Addresses with a name or password inside them cannot be used.", raw);
  return u;
}

/** Resolve the name and check every address it gives. One private address is enough to refuse. */
export async function resolvePublic(u: URL, deps: SafeDeps = {}): Promise<Resolved[]> {
  const allow = deps.allow ?? testAllowList();
  const allowed = allow.includes(u.host.toLowerCase());
  const host = u.hostname.replace(/^\[|\]$/g, "");
  if (!allowed && !isIP(host) && BLOCKED_NAME.test(host)) throw new FetchError("blocked_address", BLOCKED_WORDS, u.href);
  let addrs: Resolved[];
  if (isIP(host)) addrs = [{ address: host, family: isIP(host) }];
  else {
    try {
      addrs = await (deps.resolve ?? systemResolver)(host);
    } catch {
      throw new FetchError("network", `We could not find a site called ${host}. Check the address.`, u.href);
    }
  }
  if (!addrs.length) throw new FetchError("network", `We could not find a site called ${host}. Check the address.`, u.href);
  if (!allowed && addrs.some((a) => isBlockedAddress(a.address))) throw new FetchError("blocked_address", BLOCKED_WORDS, u.href);
  return addrs;
}

const header = (h: TransportResponse["headers"], k: string): string => {
  const v = h[k];
  return (Array.isArray(v) ? v[0] : v) ?? "";
};

/** One guarded GET: at most `maxRedirects` hops, each resolved and checked again, one clock over the whole thing, a size cap on the unpacked body. */
export async function safeGet(raw: string, o: SafeOptions = {}): Promise<SafeResult> {
  const maxBytes = o.maxBytes ?? LIMITS.feedBytes;
  const timeoutMs = o.timeoutMs ?? LIMITS.timeoutMs;
  const maxRedirects = o.maxRedirects ?? LIMITS.redirects;
  const what = o.what ?? "feed";
  let url = parseWebUrl(raw);
  const ctl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      reject(new FetchError("timeout", `${url.host} took too long to answer (more than ${Math.round(timeoutMs / 1000)} seconds).`, raw));
      ctl.abort();
    }, timeoutMs);
  });
  const tooBig = () => new FetchError("too_big", `That ${what} is bigger than ${Math.round(maxBytes / 1024 / 1024)} MB, which is the limit.`, raw);
  let open: TransportResponse | undefined;
  const run = async (): Promise<SafeResult> => {
    for (let hop = 0; ; hop++) {
      const addresses = await resolvePublic(url, o);
      if (ctl.signal.aborted) throw new FetchError("timeout", `${url.host} took too long to answer.`, raw);
      const res = await (o.transport ?? nodeTransport)({
        url, addresses, signal: ctl.signal,
        headers: { host: url.host, "user-agent": o.userAgent ?? USER_AGENT, accept: o.accept ?? "*/*", "accept-encoding": "gzip, deflate, br" },
      });
      open = res;
      if ([301, 302, 303, 307, 308].includes(res.status)) {
        const loc = header(res.headers, "location");
        res.close();
        if (!loc) throw new FetchError("http_error", `${url.host} sent us elsewhere without saying where.`, raw);
        if (hop >= maxRedirects) throw new FetchError("too_many_redirects", `That address sends us on more than ${maxRedirects} times, so we stopped.`, raw);
        let next: URL;
        try { next = new URL(loc, url); } catch { throw new FetchError("bad_url", `${url.host} sent us to an address we cannot read.`, raw); }
        url = parseWebUrl(next.href);
        continue;
      }
      if (res.status < 200 || res.status >= 300) {
        res.close();
        if (res.status === 404 || res.status === 410) throw new FetchError("not_found", `${url.host} says there is nothing at ${url.pathname}.`, raw);
        if (res.status === 401 || res.status === 403) throw new FetchError("forbidden", `${url.host} would not let us in (error ${res.status}). It may need a login or a key.`, raw);
        if (res.status >= 500) throw new FetchError("server_error", `${url.host} had a problem on its side (error ${res.status}). Try again later.`, raw);
        throw new FetchError("http_error", `${url.host} answered with error ${res.status}.`, raw);
      }
      if (Number(header(res.headers, "content-length") || 0) > maxBytes) { res.close(); throw tooBig(); }
      const enc = header(res.headers, "content-encoding").toLowerCase();
      const unzip = enc === "gzip" || enc === "x-gzip" ? createGunzip() : enc === "deflate" ? createInflate() : enc === "br" ? createBrotliDecompress() : null;
      let stream: AsyncIterable<Uint8Array> = res.body;
      if (unzip) {
        const { Readable } = await import("node:stream");
        const src = Readable.from(res.body);
        src.on("error", (e) => unzip.destroy(e));
        stream = src.pipe(unzip);
      }
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const c of stream) {
        size += c.byteLength;
        if (size > maxBytes) { res.close(); unzip?.destroy(); throw tooBig(); }
        chunks.push(c);
      }
      return { url: url.href, status: res.status, contentType: header(res.headers, "content-type"), body: Buffer.concat(chunks) };
    }
  };
  try {
    return await Promise.race([run(), deadline]);
  } catch (e) {
    if (e instanceof FetchError) throw e;
    if (ctl.signal.aborted) throw new FetchError("timeout", `${url.host} took too long to answer (more than ${Math.round(timeoutMs / 1000)} seconds).`, raw);
    throw new FetchError("network", `We could not reach ${url.host}. Check the address and that the site is up.`, raw);
  } finally {
    clearTimeout(timer);
    open?.close();
  }
}

/** Bytes to text, honouring a byte order mark, the server's charset or the XML declaration. */
export function decodeText(body: Buffer, contentType = ""): string {
  let charset = /charset=["']?([\w-]+)/i.exec(contentType)?.[1];
  if (body[0] === 0xff && body[1] === 0xfe) charset = "utf-16le";
  else if (body[0] === 0xfe && body[1] === 0xff) charset = "utf-16be";
  charset ??= /^[^<]{0,4}<\?xml[^>]*encoding=["']([\w-]+)["']/i.exec(body.subarray(0, 200).toString("latin1"))?.[1];
  try {
    return new TextDecoder(charset ?? "utf-8").decode(body);
  } catch {
    return new TextDecoder("utf-8").decode(body);
  }
}

/** The connectors' Fetcher over the guarded GET. Used for feeds an editor typed in. */
export class GuardedFetcher implements Fetcher {
  constructor(private readonly o: SafeOptions = {}) {}
  async get(url: string, opts: { accept?: string } = {}): Promise<FetchResult> {
    const r = await safeGet(url, { ...this.o, accept: opts.accept ?? this.o.accept });
    return { url: r.url, status: r.status, contentType: r.contentType, text: decodeText(r.body, r.contentType) };
  }
}
