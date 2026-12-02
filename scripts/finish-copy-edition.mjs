#!/usr/bin/env node
// Makes the "newspaper finish" COPY of the demo edition on a running stack, through the public API: the same articles as the
// frozen 3 December edition, under another edition name, laid out as typed newspaper pages with free-licence file pictures and
// fictional house advertisements. The result is an unpublished draft plus a screen PDF; nothing is published and the frozen
// edition is only ever READ. Safe to run again (the copy is re-planned; approved pages are left alone).
//
//   API_URL=http://127.0.0.1:8100 FINISH_EMAIL=... FINISH_PASSWORD=... node scripts/finish-copy-edition.mjs [--name finish] [--pages 4] [--out dir]
//   or FINISH_COOKIE="name=value" instead of the e-mail and password (a signed-in session of that paper).
// Needs the pictures of fixtures/demo-site/finish-photos.json in PHOTO_DIR (default /srv/epaper/demo-assets/ta/photos).
// Nothing secret is printed.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import sharp from "sharp";

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const here = (p) => new URL(p, import.meta.url);
const fail = (msg, r) => { console.error(`FAILED: ${msg}${r ? ` (HTTP ${r.status}: ${JSON.stringify(r.json).slice(0, 300)})` : ""}`); process.exit(1); };

const conf = Object.fromEntries(readFileSync(here("../ops/frozen-edition.conf"), "utf8").split("\n").map((l) => /^(\w+)=(.*)$/.exec(l.trim())).filter(Boolean).map((m) => [m[1], m[2].trim()]));
const API = (process.env.API_URL ?? arg("--api", "http://127.0.0.1:8100")).replace(/\/$/, "");
const SLUG = arg("--paper", conf.FROZEN_PAPER);
const SOURCE = arg("--from-edition", conf.FROZEN_EDITION);
const NAME = arg("--name", "finish");
const PAGES = Number(arg("--pages", "4"));
const OUT = arg("--out", null);
const PHOTOS = process.env.PHOTO_DIR ?? "/srv/epaper/demo-assets/ta/photos";
const photos = JSON.parse(readFileSync(here("../fixtures/demo-site/finish-photos.json"), "utf8"));
const ads = JSON.parse(readFileSync(here("../fixtures/demo-site/house-ads.json"), "utf8")).ads;

let cookie = process.env.FINISH_COOKIE ?? "";
async function call(method, path, body, headers = {}) {
  const raw = Buffer.isBuffer(body) || body instanceof FormData;
  const r = await fetch(API + path, { method, headers: { ...(cookie ? { cookie } : {}), ...(body && !raw ? { "content-type": "application/json" } : {}), ...headers }, body: body ? (raw ? body : JSON.stringify(body)) : undefined });
  const sc = r.headers.getSetCookie(); if (sc.length) cookie = sc.map((x) => x.split(";")[0]).join("; ");
  if ((r.headers.get("content-type") ?? "").includes("pdf")) return { status: r.status, bytes: Buffer.from(await r.arrayBuffer()) };
  const text = await r.text(); let json; try { json = JSON.parse(text); } catch { json = text; }
  return { status: r.status, json };
}
async function until(what, fn, ms = 600000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { const v = await fn(); if (v) return v; await new Promise((r) => setTimeout(r, 2000)); }
  fail(`timed out waiting for ${what}`);
}

if (!cookie) {
  if (!process.env.FINISH_EMAIL || !process.env.FINISH_PASSWORD) fail("set FINISH_COOKIE, or FINISH_EMAIL and FINISH_PASSWORD");
  const r = await call("POST", "/v1/auth/login", { email: process.env.FINISH_EMAIL, password: process.env.FINISH_PASSWORD, paper: SLUG });
  if (r.status !== 200) fail("sign-in", r);
}

// 1. read (only read) the source edition
let r = await call("GET", `/v1/editions/${SOURCE}`);
if (r.status !== 200) fail(`could not read the source edition ${SOURCE} (is the session on the paper ${SLUG}?)`, r);
const src = r.json;
if (NAME === src.name || NAME === "Main" || NAME === "") fail(`"${NAME}" is the name of a real edition: choose another name for the copy`);
const ids = [...new Set(src.pages.flatMap((p) => p.doc.items.map((i) => i.article_id).filter(Boolean)))];
const arts = src.articles.filter((a) => ids.includes(a.id));
if (arts.length < 8) fail(`only ${arts.length} articles found in the source edition`);
console.log(`source edition read: ${src.date} "${src.name}", ${src.pages.length} pages, ${arts.length} articles`);

// 2. the file pictures, uploaded to the paper (the same bytes again give the same picture, never a second copy)
const overrides = {};
for (const a of arts) {
  const slug = new URL(a.url).pathname.split("/").pop().replace(/\.html$/, "");
  const o = {};
  if (a.section === "opinion") o.kicker = "Opinion";
  else o.dateline = "Riverton";
  if (photos.quote?.[slug]) o.quote = photos.quote[slug];
  if (photos.quote_by?.[slug]) o.quote_by = photos.quote_by[slug];
  const p = photos.photos[slug];
  if (p) {
    const bytes = await sharp(join(PHOTOS, p.file)).rotate().resize({ width: 3600, height: 3600, fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
    const form = new FormData();
    form.set("file", new Blob([bytes], { type: "image/jpeg" }), p.file);
    const up = await call("POST", "/v1/assets", form);
    if (up.status !== 201) fail(`could not upload ${p.file}`, up);
    o.photo = { asset_id: up.json.asset.id, caption: p.caption, credit: p.credit, focal: p.focal };
  }
  overrides[a.id] = o;
}
console.log(`${Object.values(overrides).filter((o) => o.photo).length} file pictures in the store`);

// 3. the copy edition
r = await call("POST", "/v1/editions", { paper: SLUG, date: src.date, template_set: src.template_set, name: NAME });
if (r.status >= 300) fail("could not create the copy edition", r);
const copy = r.json.id;
if (copy === SOURCE || copy === conf.FROZEN_EDITION) fail("that is the frozen edition: nothing was changed");
console.log(`copy edition ${copy} (${r.json.existed ? "already there, planning it again" : "new"})`);

r = await call("POST", `/v1/editions/${copy}/autoplan`, { pages: PAGES, article_ids: arts.map((a) => a.id), style: "typed", tagline: "Riverton's daily · demonstration edition", overrides, ads });
if (r.status >= 300) fail("auto-plan did not start", r);
const ed = await until("the planned pages", async () => {
  const e = (await call("GET", `/v1/editions/${copy}`)).json;
  return e.status === "planned" || e.status === "draft" ? e : null;
});
if (ed.status !== "planned" || ed.pages.length < PAGES) fail(`auto-plan ended with status ${ed.status} and ${ed.pages.length} pages`);
let bad = 0, prev = "";
for (const p of ed.pages) {
  const t = p.doc.page.type;
  const empty = p.doc.items.filter((i) => i.image && !(ed.pictures ?? []).some((x) => x.asset_id === i.image.asset_id) && !ed.articles.some((a) => a.images.some((x) => x.asset_id === i.image.asset_id))).length;
  console.log(`page ${p.no}: ${t}, fill ${p.fit_pct}%, ${p.doc.items.length} blocks, ${p.doc.items.filter((i) => i.image).length} photos, missing pictures ${empty}`);
  if (!t || t === prev || p.fit_pct < 85 || p.fit_pct > 100 || empty) bad++;
  prev = t;
}
const placed = new Set(ed.pages.flatMap((p) => p.doc.items.map((i) => i.article_id).filter(Boolean)));
const left = arts.filter((a) => !placed.has(a.id));
if (left.length) { bad++; console.log("not placed:", left.map((a) => a.headline).join("; ")); }

// 4. screen PDF, without building an e-paper
r = await call("POST", `/v1/editions/${copy}/exports`, { format: "pdf_screen", build_epaper: false });
if (r.status !== 202) fail("could not start the PDF export", r);
const x = await until("the PDF", async () => {
  const y = (await call("GET", `/v1/exports/${r.json.id}`)).json;
  if (y.status === "failed") fail("the PDF export failed: " + JSON.stringify(y.log).slice(0, 300));
  return y.status === "done" ? y : null;
});
if (OUT) {
  mkdirSync(OUT, { recursive: true });
  const d = await call("GET", x.url);
  if (!d.bytes) fail("could not download the PDF", d);
  writeFileSync(join(OUT, "finish-copy.pdf"), d.bytes);
  console.log(`PDF saved to ${join(OUT, "finish-copy.pdf")}`);
}
console.log(`\nCopy edition ${copy} is an unpublished draft. Export ${x.id} done. ${bad ? `${bad} gate problem(s) above.` : "Gate: every page typed, no neighbour pair of the same type, 85-100 % full, no missing picture, every article placed."}`);
process.exit(bad ? 1 : 0);
