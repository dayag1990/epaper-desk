import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

const layoutSrc = fileURLToPath(new URL("../../packages/layout/src", import.meta.url));
const coreJumps = fileURLToPath(new URL("../../packages/core/src/jumps.ts", import.meta.url));
const themeSrc = fileURLToPath(new URL("../../packages/theme/src", import.meta.url));
const themeCss = fileURLToPath(new URL("../../packages/theme/theme.css", import.meta.url));
const theme = (f: string) => fileURLToPath(new URL(`../../packages/theme/${f}`, import.meta.url));
// The one switch for the Forme look: templates/ui.json (read at build). FORME_UI=1|0 overrides it for tests and screenshots.
const forme = process.env.FORME_UI ? process.env.FORME_UI === "1" : JSON.parse(readFileSync(fileURLToPath(new URL("../../templates/ui.json", import.meta.url)), "utf8")).forme === true;
const coreSrc = fileURLToPath(new URL("../../packages/core/src/index.ts", import.meta.url));

// The editor uses the SAME renderPage/paperCss/domFill/domFrames/domReady source as the server.
// We import those files directly (not the package barrel, which pulls in Playwright for the headless engine).
export default defineConfig({
  define: { __FORME__: JSON.stringify(forme) },
  plugins: [react()],
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: [
      { find: /^@epaper\/layout\/src\/(.*)\.js$/, replacement: layoutSrc + "/$1.ts" },
      { find: "@epaper/core/jumps", replacement: coreJumps }, // pure helper; the barrel pulls in node:crypto
      { find: "@epaper/core", replacement: coreSrc },
      { find: /^@epaper\/theme\/react$/, replacement: `${themeSrc}/react.tsx` },
      { find: /^@epaper\/theme\/theme\.css$/, replacement: themeCss },
      { find: /^@epaper\/theme\/forme$/, replacement: `${themeSrc}/forme.tsx` },
      { find: /^@epaper\/theme\/(forme(-chrome)?\.css)$/, replacement: forme ? theme("$1") : theme("forme-off.css") }, // off: nothing of Forme reaches the editor document
      { find: /^@epaper\/theme$/, replacement: `${themeSrc}/index.ts` },
    ],
  },
  server: { host: "127.0.0.1", port: 8182, fs: { allow: ["../.."] } },
  preview: { host: "127.0.0.1", port: 8180 },
  build: { target: "es2022", sourcemap: false },
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
} as Parameters<typeof defineConfig>[0]);
