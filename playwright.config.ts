import path from "node:path";
import { defineConfig } from "@playwright/test";

const baseURL = "http://127.0.0.1:3219";
const outputDir = path.resolve("test-results");
export default defineConfig({
  testDir: "./tests",
  outputDir,
  workers: 1,
  use: { baseURL },
  webServer: {
    command: "pnpm start",
    url: `${baseURL}/icon.svg`,
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
    env: {
      PORT: "3219", ALLOYFRAME_DATA_DIR: path.join(outputDir, "repair-data"),
      ALLOYFRAME_READ_ONLY: "0", ALLOYFRAME_TRUSTED_ORIGINS: "",
    },
  },
});
