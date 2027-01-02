import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  testMatch: ["safari.spec.ts", "landscape.spec.ts"],
  timeout: 45_000,
  fullyParallel: false,
  retries: 0,
  use: {
    baseURL: "http://127.0.0.1:5174",
    trace: "retain-on-failure",
    ...devices["iPhone 13"],
    viewport: { width: 844, height: 390 },
  },
  projects: [{ name: "webkit", use: { browserName: "webkit" } }],
  webServer: [
    {
      command: "dotnet run --project ../../apps/server --urls http://127.0.0.1:5100",
      url: "http://127.0.0.1:5100/api/documents",
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      command: "pnpm exec vite --config vite.test.config.ts",
      url: "http://127.0.0.1:5174",
      reuseExistingServer: true,
      timeout: 60_000,
    },
  ],
});
