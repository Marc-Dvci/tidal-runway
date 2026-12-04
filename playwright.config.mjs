import { defineConfig } from "@playwright/test";

const fork = process.env.TIDAL_FORK === "1";
export default defineConfig({
  testDir: "./web/tests",
  testMatch: fork ? "fork.spec.mjs" : "replay.spec.mjs",
  timeout: 100_000,
  workers: 1,
  use: {
    baseURL: "http://127.0.0.1:4173",
    viewport: process.env.TIDAL_MEDIA_DIR ? { width: 1280, height: 720 } : { width: 1440, height: 900 },
    deviceScaleFactor: process.env.TIDAL_MEDIA_DIR ? 2 : 1,
    launchOptions: { executablePath: process.env.TIDAL_BROWSER_PATH },
  },
  webServer: {
    command: "node node_modules/vite/bin/vite.js",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: false,
    env: { TIDAL_FORK: fork ? "1" : "0" },
  },
});
