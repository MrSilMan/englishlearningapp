import { defineConfig, devices } from "@playwright/test";
import { E2E_REDIS_INDEX, fakeSmtpPort, fakeStripePort, testEnv } from "./tests/test-database";

const port = 3106;
const baseURL = `http://localhost:${port}`;
// The production build refuses the Multicaixa mock, so its tests use a development server.
const devPort = 3108;
const devURL = `http://localhost:${devPort}`;
const DEV_ONLY = "multicaixa.spec.ts";

export default defineConfig({
  testDir: "tests/e2e",
  fullyParallel: true,
  // The servers and the database share the computer with the browsers. More than this only makes each step slower.
  workers: process.env.CI ? undefined : 4,
  globalSetup: "./tests/e2e/global-setup.ts",
  // The longest test has 160 steps and shares the computer with the others. Each step still has 5 seconds.
  timeout: 60_000,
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
    { name: "desktop", testIgnore: DEV_ONLY, dependencies: ["setup"], use: { viewport: { width: 1280, height: 800 } } },
    { name: "phone", testIgnore: DEV_ONLY, dependencies: ["setup"], use: { ...devices["Pixel 7"] } },
    {
      name: "development",
      testMatch: DEV_ONLY,
      dependencies: ["setup"],
      // Pages are compiled when they are first opened.
      timeout: 90_000,
      expect: { timeout: 30_000 },
      use: { ...devices["Pixel 7"], baseURL: devURL },
    },
  ],
  webServer: [
    {
      command: "node node_modules/tsx/dist/cli.mjs tests/fake-stripe/server.ts",
      port: fakeStripePort(E2E_REDIS_INDEX),
      env: { APP_URL: baseURL, FAKE_STRIPE_PORT: String(fakeStripePort(E2E_REDIS_INDEX)) },
      reuseExistingServer: false,
    },
    {
      command: "node node_modules/tsx/dist/cli.mjs tests/fake-smtp/server.ts",
      port: fakeSmtpPort(E2E_REDIS_INDEX) + 1,
      env: { FAKE_SMTP_PORT: String(fakeSmtpPort(E2E_REDIS_INDEX)) },
      reuseExistingServer: false,
    },
    {
      // Sends the emails. The built worker, as in production.
      command: "node dist/worker/index.mjs",
      wait: { stdout: /Worker started/ },
      env: { ...testEnv("e2e", E2E_REDIS_INDEX), APP_URL: baseURL, LOG_LEVEL: "info" },
      stdout: "ignore",
      reuseExistingServer: false,
    },
    {
      // Tests the same output that production runs. Build first with `npm run build`.
      command: "node scripts/start-standalone.mjs",
      url: `${baseURL}/entrar`,
      env: { ...testEnv("e2e", E2E_REDIS_INDEX), APP_URL: baseURL, PORT: String(port), HOSTNAME: "127.0.0.1" },
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: `node node_modules/next/dist/bin/next dev -p ${devPort}`,
      url: `${devURL}/entrar`,
      env: {
        ...testEnv("e2e", E2E_REDIS_INDEX),
        APP_URL: devURL,
        MULTICAIXA_PROVIDER: "mock",
        NEXT_DIST_DIR: ".next/e2e",
      },
      reuseExistingServer: false,
      timeout: 90_000,
    },
  ],
});
