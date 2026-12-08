import { randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

const inspectorPort = 6274;

// Keep Inspector catalog, OAuth state and secrets out of ~/.mcp-inspector.
// Workers re-evaluate this file, so values are created once and shared through
// the environment.
process.env.E2E_INSPECTOR_DIR ??= mkdtempSync(
  join(tmpdir(), "skills-e2e-inspector-"),
);

process.env.E2E_INSPECTOR_TOKEN ??= randomBytes(32).toString("hex");

const stateDir = process.env.E2E_INSPECTOR_DIR;

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.e2e.ts",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: { timeout: 15_000 },
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: `http://127.0.0.1:${inspectorPort}`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { browserName: "chromium" } }],
  webServer: {
    command: "npm run inspect",
    url: `http://127.0.0.1:${inspectorPort}`,
    reuseExistingServer: process.env.E2E_REUSE_INSPECTOR === "1",
    timeout: 180_000,
    env: {
      MCP_INSPECTOR_API_TOKEN: process.env.E2E_INSPECTOR_TOKEN,
      MCP_AUTO_OPEN_ENABLED: "false",
      MCP_CATALOG_PATH: join(stateDir, "mcp.json"),
      MCP_STORAGE_DIR: join(stateDir, "storage"),
      MCP_INSPECTOR_SECRET_STORE: "memory",
    },
  },
});
