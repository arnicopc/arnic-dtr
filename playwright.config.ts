import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;
const user = process.env.USER ?? "postgres";
export const E2E_DATABASE_URL = process.env.E2E_DATABASE_URL ?? `postgres://${user}@localhost:5432/arnic_dtr_e2e`;

const serverEnv = {
  DATABASE_URL: E2E_DATABASE_URL,
  APP_URL: `http://localhost:${PORT}`,
  BETTER_AUTH_URL: `http://localhost:${PORT}`,
  BETTER_AUTH_SECRET: "e2e-secret-e2e-secret-e2e-secret-e2e-secret",
  QR_SECRETS: "e2e:e2e-qr-secret-e2e-qr-secret-e2e-qr-secret",
  PAYROLL_DATA_KEYS: "e2e:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=",
};

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000, toHaveScreenshot: { maxDiffPixelRatio: 0.02, animations: "disabled" } },
  updateSnapshots: "missing",
  reporter: [["list"]],
  globalSetup: "./tests/e2e/global-setup.ts",
  use: {
    baseURL: `http://localhost:${PORT}`,
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  // One serial flow. Employees and verifiers run at 360 × 740; the manager steps open a 1280 × 800 desktop browser.
  projects: [{ name: "flows", use: { ...devices["Pixel 7"], viewport: { width: 360, height: 740 } } }],
  webServer: {
    command: `npx next build && npx next start -p ${PORT}`,
    url: `http://localhost:${PORT}/sign-in`,
    timeout: 300_000,
    reuseExistingServer: false,
    env: serverEnv,
  },
});
