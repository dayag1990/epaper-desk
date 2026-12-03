import { defineConfig } from "@playwright/test";

// The Tamil line-break proof: the real editor build (vite preview) against a mock API that serves the Tamil demo edition.
// Own ports so it never collides with the normal editor e2e run.
const WEB = process.env.E2E_TA_WEB ?? "8184", API = process.env.E2E_TA_API ?? "8183";

export default defineConfig({
  testDir: "e2e-ta",
  timeout: 240_000,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: { baseURL: `http://127.0.0.1:${WEB}`, headless: true },
  webServer: [
    { command: "pnpm exec tsx mock/server.ts", url: `http://127.0.0.1:${API}/healthz`, reuseExistingServer: false, timeout: 120_000, env: { MOCK_PORT: API, MOCK_SEED: "ta" } },
    { command: `pnpm exec vite preview --host 127.0.0.1 --port ${WEB} --strictPort`, url: `http://127.0.0.1:${WEB}`, reuseExistingServer: false },
  ],
});
