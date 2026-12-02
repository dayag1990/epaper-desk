import { defineConfig } from "vite";
import { fileURLToPath } from "node:url";

const themeSrc = fileURLToPath(new URL("../../packages/theme/src", import.meta.url));
const formeCss = fileURLToPath(new URL("../../packages/theme/forme.css", import.meta.url));

export default defineConfig({
  base: "./",
  esbuild: { jsx: "automatic", jsxImportSource: "preact" },
  resolve: {
    dedupe: ["preact"],
    alias: [
      { find: /^@epaper\/theme\/forme\.css$/, replacement: formeCss },
      { find: /^@epaper\/theme$/, replacement: `${themeSrc}/index.ts` },
    ],
  },
  build: { outDir: "dist", target: "es2020", sourcemap: false },
  test: { include: ["tests/**/*.test.ts"] },
} as never);
