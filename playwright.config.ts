import { defineConfig, devices } from "@playwright/test";
import { testEnv } from "./tests/test-database";

const port = 3106;
const baseURL = `http://localhost:${port}`;

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  globalSetup: "./tests/e2e/global-setup.ts",
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL,
    locale: "pt-PT",
    trace: "retain-on-failure",
    // Locally, use the browser already installed. CI installs Playwright's own.
    channel: process.env.CI ? undefined : (process.env.E2E_BROWSER ?? "chrome"),
  },
  projects: [
    { name: "setup", testMatch: "auth.setup.ts" },
    { name: "desktop", dependencies: ["setup"], use: { viewport: { width: 1280, height: 800 } } },
    { name: "phone", dependencies: ["setup"], use: { ...devices["Pixel 7"] } },
  ],
  webServer: {
    // Tests the same output that production runs. Build first with `npm run build`.
    command: "node scripts/start-standalone.mjs",
    url: `${baseURL}/entrar`,
    env: { ...testEnv("e2e", 2), APP_URL: baseURL, PORT: String(port), HOSTNAME: "127.0.0.1" },
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
