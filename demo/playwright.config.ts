import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "e2e", timeout: 60_000, workers: 1, use: { channel: "chrome", baseURL: "http://127.0.0.1:8200", screenshot: "only-on-failure" },
  webServer: [
    { command: "python3 -m uvicorn --factory relay.app:create_app --port 8280 --log-level warning", url: "http://127.0.0.1:8280/healthz", env: { RELAY_DATABASE: "/tmp/reallyyou-demo-relay.db", RELAY_MAILBOXES_PER_HOUR: "1000" } },
    { command: "node server.mjs", url: "http://127.0.0.1:8200/", env: { RELAY_URL: "http://127.0.0.1:8280" } },
  ],
});
