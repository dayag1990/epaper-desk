import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";
import { readFileSync } from "node:fs";

const themeSrc = fileURLToPath(new URL("../../packages/theme/src", import.meta.url));
const themeCss = fileURLToPath(new URL("../../packages/theme/theme.css", import.meta.url));
const theme = (f: string) => fileURLToPath(new URL(`../../packages/theme/${f}`, import.meta.url));
// The one switch for the Forme look: templates/ui.json (read at build). FORME_UI=1|0 overrides it for tests and screenshots.
const forme = process.env.FORME_UI ? process.env.FORME_UI === "1" : JSON.parse(readFileSync(fileURLToPath(new URL("../../templates/ui.json", import.meta.url)), "utf8")).forme === true;
const coreSrc = fileURLToPath(new URL("../../packages/core/src/index.ts", import.meta.url));
// Only types are imported from @epaper/core, so the bundle stays small.
// The console is served by the API under /admin; in tests `vite preview` forwards /v1 and /readyz to the in-memory mock.
const api = process.env.ADMIN_API ?? "http://127.0.0.1:8171";
const proxy = { "/v1": api, "/readyz": api };
export default defineConfig({
  define: { __FORME__: JSON.stringify(forme) },
  base: "/admin/",
  plugins: [react()],
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: [
      { find: "@epaper/core", replacement: coreSrc },
      { find: /^@epaper\/theme\/react$/, replacement: `${themeSrc}/react.tsx` },
      { find: /^@epaper\/theme\/theme\.css$/, replacement: themeCss },
      { find: /^@epaper\/theme\/forme$/, replacement: `${themeSrc}/forme.tsx` },
      { find: /^@epaper\/theme\/(forme(-chrome)?\.css)$/, replacement: theme("$1") },
      { find: /^@epaper\/theme$/, replacement: `${themeSrc}/index.ts` },
    ],
  },
  server: { host: "127.0.0.1", port: 8172, proxy },
  preview: { host: "127.0.0.1", port: 8170, proxy },
  build: { target: "es2022", sourcemap: false },
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
} as Parameters<typeof defineConfig>[0]);
