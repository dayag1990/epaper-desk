import { afterEach, describe, expect, it } from "vitest";
import { createServer, type Server } from "node:http";
import { gzipSync } from "node:zlib";
import { Readable } from "node:stream";
import { fileURLToPath } from "node:url";
import { FetchError, GuardedFetcher, isBlockedAddress, LIMITS, safeGet, testAllowList, type Transport, type TransportRequest, type Resolver } from "../src/index.js";

const PUBLIC = "93.184.216.34";
const resolver = (map: Record<string, string[]>): Resolver => async (h) => {
  const a = map[h];
  if (!a) throw new Error("ENOTFOUND");
  return a.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));
};
type Reply = { status?: number; headers?: Record<string, string>; body?: string | Buffer; chunks?: Buffer[] };
function fake(routes: Record<string, Reply>, seen: TransportRequest[] = []): Transport {
  return async (r) => {
    seen.push(r);
    const x = routes[r.url.href] ?? { status: 404 };
    return { status: x.status ?? 200, headers: x.headers ?? {}, body: Readable.from(x.chunks ?? [Buffer.from(x.body ?? "")]), close() {} };
  };
}
const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => (e as FetchError).code);

describe("address rules", () => {
  it.each([
    "127.0.0.1", "127.9.9.9", "0.0.0.0", "0.1.2.3", "10.0.0.1", "10.255.255.255", "172.16.0.1", "172.31.255.255", "192.168.1.1", "100.64.0.1", "100.127.255.255",
    "169.254.0.1", "169.254.169.254", "224.0.0.1", "255.255.255.255", "::", "::1", "fe80::1", "fe80::1%eth0", "fc00::1", "fd00:ec2::254", "fd12:3456::1", "ff02::1",
    "::ffff:127.0.0.1", "::ffff:7f00:1", "::ffff:10.0.0.1", "::ffff:169.254.169.254", "0:0:0:0:0:ffff:c0a8:0101", "::127.0.0.1", "64:ff9b::a9fe:a9fe", "2002:7f00:0001::", "2001:db8::1", "not-an-ip",
  ])("refuses %s", (ip) => expect(isBlockedAddress(ip)).toBe(true));
  it.each(["93.184.216.34", "8.8.8.8", "172.15.0.1", "172.32.0.1", "100.63.0.1", "100.128.0.1", "192.169.0.1", "169.253.0.1", "2606:4700::6810:84e5", "2a00:1450:4009::200e", "::ffff:8.8.8.8"])(
    "allows %s", (ip) => expect(isBlockedAddress(ip)).toBe(false));
});

describe("safeGet", () => {
  it("only http and https, no name or password in the address", async () => {
    for (const u of ["file:///etc/passwd", "ftp://a.example/x", "gopher://a.example", "javascript:alert(1)", "data:text/plain,x", "not a url", "http://user:pw@a.example/"])
      expect(await code(safeGet(u, { resolve: resolver({}), transport: fake({}), allow: [] }))).toBe("bad_url");
  });
  it("refuses localhost and private literals in every spelling, before any connection", async () => {
    const seen: TransportRequest[] = [];
    for (const u of ["http://localhost/", "http://LOCALHOST:8100/v1/x", "http://app.localhost/", "http://127.0.0.1/", "http://127.1/", "http://2130706433/", "http://0x7f.0.0.1/", "http://0177.0.0.1/", "http://[::1]/", "http://[::ffff:127.0.0.1]/", "http://169.254.169.254/latest/meta-data/", "http://[fd00:ec2::254]/", "http://10.1.2.3/", "http://metadata.google.internal/"])
      expect(await code(safeGet(u, { resolve: resolver({}), transport: fake({}, seen), allow: [] }))).toBe("blocked_address");
    expect(seen).toHaveLength(0);
  });
  it("checks AFTER the name is resolved; one private address among public ones is enough", async () => {
    const seen: TransportRequest[] = [];
    const resolve = resolver({ "evil.example": ["127.0.0.1"], "mixed.example": [PUBLIC, "10.0.0.5"], "v6.example": ["fe80::1"], postgres: ["172.18.0.2"] });
    for (const h of ["evil.example", "mixed.example", "v6.example", "postgres"]) expect(await code(safeGet(`http://${h}/`, { resolve, transport: fake({}, seen), allow: [] }))).toBe("blocked_address");
    expect(seen).toHaveLength(0);
  });
  it("connects to the address that was checked (the name is not asked twice)", async () => {
    let asked = 0;
    const seen: TransportRequest[] = [];
    const resolve: Resolver = async () => [{ address: asked++ === 0 ? PUBLIC : "127.0.0.1", family: 4 }];
    await safeGet("http://rebind.example/f", { resolve, transport: fake({ "http://rebind.example/f": { body: "ok" } }, seen), allow: [] });
    expect(asked).toBe(1);
    expect(seen[0]!.addresses).toEqual([{ address: PUBLIC, family: 4 }]);
  });
  it("checks every redirect hop again and stops after 3", async () => {
    const resolve = resolver({ "a.example": [PUBLIC], "inner.example": ["192.168.0.10"] });
    const to = (location: string): Reply => ({ status: 302, headers: { location } });
    const go = (routes: Record<string, Reply>, seen: TransportRequest[] = []) => code(safeGet("http://a.example/0", { resolve, transport: fake(routes, seen), allow: [] }));
    for (const bad of ["http://169.254.169.254/latest", "http://127.0.0.1:8100/", "http://inner.example/", "http://[::1]/"]) {
      const seen: TransportRequest[] = [];
      expect(await go({ "http://a.example/0": to(bad) }, seen)).toBe("blocked_address");
      expect(seen).toHaveLength(1);
    }
    expect(await go({ "http://a.example/0": to("file:///etc/passwd") })).toBe("bad_url");
    const three = { "http://a.example/0": to("/1"), "http://a.example/1": to("/2"), "http://a.example/2": to("/3"), "http://a.example/3": { body: "ok" } };
    expect(await go(three)).toBe("ok");
    const seen: TransportRequest[] = [];
    expect(await go({ ...three, "http://a.example/3": to("/4") }, seen)).toBe("too_many_redirects");
    expect(seen).toHaveLength(4);
  });
  it("gives up after the time limit", async () => {
    const never: Transport = () => new Promise(() => {});
    const e = await safeGet("http://a.example/", { resolve: resolver({ "a.example": [PUBLIC] }), transport: never, timeoutMs: 60, allow: [] }).catch((x) => x);
    expect(e.code).toBe("timeout");
    expect(e.message).toMatch(/took too long/);
    expect(LIMITS.timeoutMs).toBe(10_000);
  });
  it("stops at the size limit, whether the server admits the size or not, also when packed", async () => {
    const resolve = resolver({ "a.example": [PUBLIC] });
    const get = (r: Reply) => code(safeGet("http://a.example/", { resolve, transport: fake({ "http://a.example/": r }), maxBytes: 1000, allow: [] }));
    expect(await get({ headers: { "content-length": "5000" }, body: "x" })).toBe("too_big");
    expect(await get({ chunks: [Buffer.alloc(600), Buffer.alloc(600)] })).toBe("too_big");
    expect(await get({ headers: { "content-encoding": "gzip" }, body: gzipSync(Buffer.alloc(100_000)) })).toBe("too_big");
    expect(await get({ body: "x".repeat(1000) })).toBe("ok");
    expect([LIMITS.feedBytes, LIMITS.xmlBytes, LIMITS.imageBytes].map((n) => n / 1024 / 1024)).toEqual([5, 10, 8]);
  });
  it("says plainly what went wrong", async () => {
    const resolve = resolver({ "a.example": [PUBLIC] });
    const e = await safeGet("http://nosuch.example/", { resolve, transport: fake({}), allow: [] }).catch((x) => x);
    expect(e.message).toMatch(/could not find a site/);
    expect(await code(safeGet("http://a.example/gone", { resolve, transport: fake({}), allow: [] }))).toBe("not_found");
  });
});

describe("the test-only allow list", () => {
  let server: Server | undefined;
  afterEach(() => new Promise<void>((ok) => (server ? server.close(() => ok()) : ok())));
  it("is empty unless the variable is set", () => {
    expect(testAllowList({})).toEqual([]);
    expect(testAllowList({ IMPORT_TEST_ALLOW_PRIVATE_HOSTS: "127.0.0.1:9240, a.test:1" })).toEqual(["127.0.0.1:9240", "a.test:1"]);
  });
  it("opens exactly the listed host and port over a real connection, and nothing else", async () => {
    server = createServer((req, res) => {
      if (req.url === "/jump") return void res.writeHead(302, { location: "http://127.0.0.1:1/" }).end();
      res.writeHead(200, { "content-type": "text/plain", "content-encoding": "gzip" }).end(gzipSync("hello"));
    });
    await new Promise<void>((ok) => server!.listen(0, "127.0.0.1", ok));
    const port = (server.address() as { port: number }).port;
    const allow = [`127.0.0.1:${port}`];
    expect((await new GuardedFetcher({ allow }).get(`http://127.0.0.1:${port}/x`)).text).toBe("hello");
    expect(await code(safeGet(`http://127.0.0.1:${port}/jump`, { allow }))).toBe("blocked_address");
    expect(await code(safeGet(`http://127.0.0.1:${port}/x`, { allow: [] }))).toBe("blocked_address");
    // a made-up name pinned to the checked address reaches the server: the real transport uses our answer, not the system's
    const viaName = await safeGet(`http://pinned.invalid:${port}/x`, { allow: [`pinned.invalid:${port}`], resolve: async () => [{ address: "127.0.0.1", family: 4 }] });
    expect(viaName.body.toString()).toBe("hello");
  });
});
