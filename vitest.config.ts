import { defineConfig } from "vitest/config";
import path from "node:path";
export const TEST_DB_NAME = process.env.TEST_DB_NAME ?? "lwf_alex_test"; // override to run two suites side by side
export const TEST_DB_URL = `postgres://postgres:lwf@localhost:54329/${TEST_DB_NAME}`;
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: {
    include: ["tests/**/*.test.ts"], testTimeout: 30000, fileParallelism: false, globalSetup: ["tests/global-setup.ts"], setupFiles: ["tests/env.ts"],
    env: {
      DATABASE_URL: TEST_DB_URL, MOCK_PROVIDERS: "true", OUTBOUND_MODE: "test", DIALER_ENABLED: "true", AUTH_SECRET: "test-secret-test-secret-test-secret-1",
      APP_BASE_URL: "https://alex.test", CRON_SECRET: "cron-test", AGENT_TOOL_SECRET: "tools-test", ELEVENLABS_WEBHOOK_SECRET: "el-test-secret",
      TWILIO_AUTH_TOKEN: "twilio-test-token", TWILIO_MESSAGING_SERVICE_SID: "MGtest", TWILIO_ACCOUNT_SID: "ACtest", NODE_ENV: "test",
    },
  },
});
