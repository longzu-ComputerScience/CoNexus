import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests run against a running stack (web on 3010, API on 8010) seeded with
 * `python -m conexus.cli seed` and `python -m conexus.cli dev-fixtures`, with the API started with
 * CONEXUS_RATE_LIMITS_ENABLED=false so repeated test logins are not throttled.
 * Locally the installed Microsoft Edge is used (PW_CHANNEL=msedge); CI installs Chromium instead.
 */
const channel = process.env.PW_CHANNEL || undefined;

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: {
    baseURL: process.env.E2E_BASE_URL ?? "http://localhost:3010",
    locale: "vi-VN",
    timezoneId: "Asia/Ho_Chi_Minh",
    trace: "retain-on-failure",
  },
  projects: [
    { name: "desktop", use: { ...devices["Desktop Chrome"], channel }, testIgnore: /mobile.spec.ts/ },
    { name: "mobile", use: { ...devices["Pixel 7"], channel }, testMatch: /mobile\.spec\.ts/ },
  ],
});
