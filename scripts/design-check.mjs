#!/usr/bin/env node
// The Forme design check (docs/DESIGN.md). Fails on: colours or fonts outside the tokens, uppercase or letter-spaced
// labels, corner shapes other than the button shape, gradients and shadows. App chrome only: page templates and
// packages/layout (the newspaper page) are exempt.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("..", import.meta.url));
const walk = (d) => readdirSync(d).flatMap((n) => { const f = path.join(d, n); return statSync(f).isDirectory() ? (n === "fonts" ? [] : walk(f)) : [f]; });
const rel = (f) => path.relative(root, f).split(path.sep).join("/");

/** Old-look style sheets, kept only while the switch (templates/ui.json) can still be off. They may only get cleaner. */
export const LEGACY = { "packages/theme/theme.css": 0, "apps/admin/src/style.css": 0, "apps/editor/src/style.css": 0 };
/** The story reading view prints in the paper's own text fonts (section G). */
const EXEMPT = new Set(["apps/reader/src/story-fonts.css"]);

export function files() {
  const src = ["apps/admin/src", "apps/editor/src", "apps/reader/src"].flatMap((d) => walk(path.join(root, d)));
  const theme = ["packages/theme/forme.css", "packages/theme/forme-chrome.css", "packages/theme/src/forme.tsx", "packages/theme/src/react.tsx"].map((f) => path.join(root, f));
  return [...src, ...theme].map(rel).filter((f) => /\.(css|tsx)$/.test(f) && !EXEMPT.has(f) && !(f in LEGACY));
}

const SHAPES = new Set(["0", "var(--fm-radius)", "var(--radius)", "10px 0 10px 0", "10px 0 0 0", "0 0 10px 0"]);
const FONT_OK = /var\(--fm-font\)|var\(--font(-head)?\)|var\(--story-font[\w-]*\)|^\s*inherit/;

export function problems(file, text) {
  const out = [];
  const css = file.endsWith(".css");
  const raw = text.split("\n");
  text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, " ")).split("\n").forEach((line, i) => {
    // marked lines are the newspaper itself, not app chrome: the page canvas, or the story in the paper's own text face
    if (/design-check: (page|story)\b/.test(raw[i])) return;
    const bad = (what) => out.push(`${file}:${i + 1}: ${what}`);
    if (/@font-face/.test(line) && file === "packages/theme/forme.css") return;
    const tokenDef = file === "packages/theme/forme.css" && /^\s*--fm-[\w-]+:/.test(line);
    if (!tokenDef) {
      if (/#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b(?![\w-])/.test(css ? line.replace(/^[^{]*\{/, "{") : (line.match(/["'`][^"'`]*["'`]/g) ?? []).filter((s) => !/^["'`]#\//.test(s)).join(" "))) bad("colour outside the tokens");
      if (/\b(?:rgba?|hsla?)\(/.test(line)) bad("colour outside the tokens");
      if (/(?<![-\w])(?:color|background|border(?:-\w+)?|fill|stroke|outline)\s*:\s*["']?[^;}"']*\b(?:white|black|red|blue|green|grey|gray|yellow|cyan|magenta|orange)\b(?![-)])/.test(line)) bad("named colour outside the tokens");
    }
    for (const m of line.matchAll(/(?:font-family\s*:|fontFamily\s*:\s*["'`]|(?<![-\w])font\s*:)\s*([^;}"'`]*(?:["'][^;}]*)?)/g)) if (!tokenDef && m[1].trim() && !FONT_OK.test(m[1])) bad("font outside the tokens");
    if (/text-transform\s*:\s*uppercase|textTransform\s*:\s*["']uppercase/.test(line)) bad("uppercase label");
    if (/(?:letter-spacing\s*:\s*|letterSpacing\s*:\s*["']?)(?!0\b|normal|-)[\d.]/.test(line)) bad("letter-spaced label");
    for (const m of line.matchAll(/border(?:-(?:top|bottom)-(?:left|right))?-radius\s*:\s*([^;}]+)|borderRadius\s*:\s*["']?([^,}"']+)/g)) { const v = (m[1] ?? m[2]).replace(/!important/, "").trim(); if (!SHAPES.has(v)) bad(`corner shape ${v}`); }
    if (/gradient\(/.test(line)) bad("gradient");
    if (/(?:box-shadow|text-shadow)\s*:(?!\s*none)|(?:boxShadow|textShadow)\s*:\s*["'](?!none)|drop-shadow\(/.test(line)) bad("shadow");
  });
  return out;
}
export const check = (list = files()) => list.flatMap((f) => problems(f, readFileSync(path.join(root, f), "utf8")));
export const legacyCounts = () => Object.fromEntries(Object.keys(LEGACY).map((f) => [f, problems(f, readFileSync(path.join(root, f), "utf8")).length]));

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const found = check();
  if (process.argv.includes("--legacy")) console.log(legacyCounts());
  console.log(found.length ? `${found.join("\n")}\n${found.length} design problems` : `design check passed (${files().length} files)`);
  process.exit(found.length ? 1 : 0);
}
