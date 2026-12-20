import os from "node:os";
import path from "node:path";
import { defineConfig, devices } from "@playwright/test";

const port = Number(process.env.PLAYOS_E2E_PORT || "3105");
const baseURL = `http://127.0.0.1:${port}`;
const stateFile = path.join(os.tmpdir(), "playos-e2e-state.json");

process.env.PLAYOS_E2E_STATE_FILE = stateFile;
process.env.PLAYOS_E2E_PORT = String(port);

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  reporter: "list",
  use: {
    baseURL,
    viewport: { width: 390, height: 844 },
    trace: "retain-on-failure",
  },
  projects: [
    {
      name: "mobile-chromium",
      use: {
        ...devices["Pixel 7"],
        viewport: { width: 390, height: 844 },
      },
    },
  ],
  webServer: {
    command: "node ./e2e/run-e2e-server.mjs",
    url: `${baseURL}/api/public/config`,
    reuseExistingServer: false,
    stdout: "pipe",
    stderr: "pipe",
    timeout: 120_000,
    env: {
      ...process.env,
      PLAYOS_E2E_PORT: String(port),
      PLAYOS_E2E_STATE_FILE: stateFile,
    },
  },
});
