import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

// No Caddy in the unit tests: read the front door's own lists out of caddy/Caddyfile and apply them the way Caddy does
// (named matcher = method AND path, and none of the `not` blocks).
const text = readFileSync(fileURLToPath(new URL("../../../caddy/Caddyfile", import.meta.url)), "utf8");
const block = (name: string) => new RegExp(`\\t@${name} \\{\\n([\\s\\S]*?)\\n\\t\\}\\n`).exec(text)![1]!;
const words = (s: string, k: string) => new RegExp(`^\\s*${k} (.+)$`, "m").exec(s)![1]!.trim().split(/\s+/);
const glob = (p: string, path: string) => (p.endsWith("/*") ? path.startsWith(p.slice(0, -1)) : path === p);
function refused(method: string, path: string): boolean {
  return ["serveronly", "importother"].some((n) => {
    const b = block(n);
    const nots = [...b.matchAll(/not \{([\s\S]*?)\}/g)].map((m) => m[1]!);
    const top = b.replace(/not \{[\s\S]*?\}/g, "");
    return words(top, "method").includes(method) && words(top, "path").some((p) => glob(p, path))
      && !nots.some((x) => words(x, "method").includes(method) && new RegExp(words(x, "path_regexp")[0]!).test(path));
  });
}
const ID = "11111111-2222-3333-4444-555555555555";

describe("the front door (caddy/Caddyfile)", () => {
  it.each([
    ["POST", "/v1/import/feeds"], ["POST", "/v1/import/files"], ["POST", "/v1/import/editions"], ["POST", `/v1/import/sources/${ID}/sync`], ["POST", `/v1/import/sources/${ID}/image-base`], ["DELETE", `/v1/import/sources/${ID}`],
    ["GET", "/v1/import"], ["GET", "/v1/admin/sources"], ["POST", "/v1/auth/login"], ["POST", `/v1/editions/${ID}/exports`], ["POST", `/v1/epaper/editions/${ID}/publish`],
  ])("lets %s %s through", (m, p) => expect(refused(m, p)).toBe(false));
  it.each([
    ["POST", "/v1/sources"], ["POST", "/v1/sources/wizard"], ["POST", `/v1/sources/${ID}/sync`], ["POST", `/v1/sources/${ID}/test`], ["POST", `/v1/sources/${ID}/keys`], ["DELETE", `/v1/sources/${ID}`],
    ["PATCH", `/v1/admin/sources/${ID}`], ["POST", "/v1/jobs"], ["POST", "/v1/members"], ["PATCH", `/v1/admin/members/${ID}`], ["DELETE", `/v1/admin/keys/${ID}`], ["PATCH", "/v1/admin/paper"], ["PUT", "/v1/admin/ai"],
    ["POST", "/v1/webhooks"], ["POST", `/v1/admin/webhooks/${ID}/test`], ["POST", "/v1/ingest/articles"],
    ["POST", "/v1/import/wizard"], ["DELETE", "/v1/import/feeds"], ["PUT", "/v1/import/feeds"], ["POST", `/v1/import/sources/${ID}/keys`], ["POST", `/v1/import/sources/${ID}/sync/x`], ["PATCH", `/v1/import/sources/${ID}`],
    ["PUT", `/v1/import/sources/${ID}/image-base`], ["PATCH", `/v1/import/sources/${ID}/image-base`], ["DELETE", `/v1/import/sources/${ID}/image-base`], ["POST", `/v1/import/sources/${ID}/image-base/x`],
  ])("refuses %s %s", (m, p) => expect(refused(m, p)).toBe(true));
});
