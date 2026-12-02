import { describe, expect, it, beforeEach } from "vitest";
import { checkGuessing, recordGuess } from "../src/lib/loginguard.js";
import { resetLimits } from "../src/lib/ratelimit.js";
import { publicPapers, publicUrl } from "../src/lib/publicedge.js";

describe("wrong-password limit", () => {
  beforeEach(() => resetLimits());
  it("stops one address after five wrong tries on one account, and not before", () => {
    for (let i = 0; i < 5; i++) { checkGuessing("1.2.3.4", "a@x.test"); recordGuess("1.2.3.4", "a@x.test"); }
    expect(() => checkGuessing("1.2.3.4", "A@x.test")).toThrow(/Too many wrong tries/);
    expect(() => checkGuessing("9.9.9.9", "a@x.test")).not.toThrow();
  });
  it("stops an account that many addresses are guessing", () => {
    for (let i = 0; i < 30; i++) recordGuess(`10.0.0.${i}`, "a@x.test");
    expect(() => checkGuessing("9.9.9.9", "a@x.test")).toThrow();
  });
});
describe("public names", () => {
  const req = (headers: Record<string, string>) => ({ headers }) as any;
  it("limits papers only when the front door says so", () => {
    expect(publicPapers(req({}))).toBeNull();
    expect(publicPapers(req({ "x-public-papers": "thenpothigai" }))).toEqual(["thenpothigai"]);
  });
  it("rewrites demo story links only for a public https origin", () => {
    expect(publicUrl(req({ "x-public-origin": "https://paper.example.test" }), "http://localhost:8102/demo-site-ta/a.html")).toBe("https://paper.example.test/demo-site-ta/a.html");
    expect(publicUrl(req({}), "http://localhost:8102/x")).toBe("http://localhost:8102/x");
  });
});
