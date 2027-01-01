import { defineConfig } from "vitest/config";

const databaseUrl =
  process.env.TEST_DATABASE_URL ?? "postgresql://postgres:postgres@localhost:5433/ticket_booking_test?schema=public";

// The tests delete all rows, so refuse to run against anything but a test database.
if (!new URL(databaseUrl).pathname.endsWith("_test")) {
  throw new Error("TEST_DATABASE_URL must point to a database whose name ends in _test");
}

// Set here so global setup (migrations) and the tests both use the test database.
process.env.DATABASE_URL = databaseUrl;

export default defineConfig({
  test: {
    include: ["tests/integration/**/*.test.ts"],
    globalSetup: ["tests/integration/global-setup.ts"],
    fileParallelism: false,
    env: {
      DATABASE_URL: databaseUrl,
      JWT_SECRET: "integration-test-secret-at-least-32-characters",
    },
  },
});
