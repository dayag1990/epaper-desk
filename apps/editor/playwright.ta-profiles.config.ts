import { defineConfig } from "@playwright/test";

// The Tamil break proof on the new broadsheet profiles: the real editor build against two mock APIs, one per justification
// mode. Own ports so it never collides with the other editor e2e runs.
export default defineConfig({
  testDir: "e2e-ta-profiles",
  timeout: 400_000,
  fullyParallel: false,
  workers: 1,
  reporter: "list",
  use: { baseURL: "http://127.0.0.1:8187", headless: true },
  webServer: [
    { command: "pnpm exec tsx mock/server.ts", url: "http://127.0.0.1:8185/healthz", reuseExistingServer: false, timeout: 400_000, env: { MOCK_PORT: "8185", MOCK_SEED: "ta-broadsheet-standard" } },
    { command: "pnpm exec tsx mock/server.ts", url: "http://127.0.0.1:8186/healthz", reuseExistingServer: false, timeout: 400_000, env: { MOCK_PORT: "8186", MOCK_SEED: "ta-broadsheet-oblique-letterspaced" } },
    { command: "pnpm exec vite preview --host 127.0.0.1 --port 8187 --strictPort", url: "http://127.0.0.1:8187", reuseExistingServer: false },
  ],
});
