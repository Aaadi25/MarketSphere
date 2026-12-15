import { defineConfig } from "@playwright/test";
// Uses the locally installed Chrome (no browser download). Expects web on :3000 and API on :4000 (seeded).
export default defineConfig({
  testDir: "./e2e", timeout: 60_000, retries: 0,
  reporter: [["list"], ["junit", { outputFile: "test-results/e2e-junit.xml" }]],
  use: { baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3000", channel: "chrome", screenshot: "only-on-failure" },
});
