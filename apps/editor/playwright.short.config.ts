import { defineConfig } from "@playwright/test";

// Short-story pages in the real editor build (vite preview) against a mock API serving two planned editions of synthetic stories.
const WEB = process.env.E2E_SHORT_WEB ?? "8710", API = process.env.E2E_SHORT_API ?? "8711";

export default defineConfig({
  testDir: "e2e-short",
  timeout: 240_000,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: { baseURL: `http://127.0.0.1:${WEB}`, headless: true, viewport: { width: 1440, height: 900 } },
  webServer: [
    { command: "pnpm exec tsx mock/server.ts", url: `http://127.0.0.1:${API}/healthz`, reuseExistingServer: false, timeout: 200_000, env: { MOCK_PORT: API, MOCK_SEED: "short" } },
    { command: `pnpm exec vite preview --host 127.0.0.1 --port ${WEB} --strictPort`, url: `http://127.0.0.1:${WEB}`, reuseExistingServer: false },
  ],
});
