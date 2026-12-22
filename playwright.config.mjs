import { defineConfig, devices } from "@playwright/test";

const BASE_URL = "http://127.0.0.1:4173/lectura-ai-pro/";
const chromiumArgs = ["--no-sandbox", "--autoplay-policy=no-user-gesture-required"];
const mobile = (width, height) => ({ viewport: { width, height }, isMobile: true, hasTouch: true });

export default defineConfig({
  testDir: "./tests/e2e",
  outputDir: "./test-results",
  timeout: 90_000,
  expect: { timeout: 12_000 },
  fullyParallel: false,
  workers: 2,
  retries: 0,
  reporter: [["list"], ["html", { outputFolder: "playwright-report", open: "never" }]],
  use: {
    baseURL: BASE_URL,
    acceptDownloads: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "off",
    serviceWorkers: "allow",
  },
  webServer: {
    command: "node tests/server.mjs 4173",
    url: BASE_URL,
    reuseExistingServer: false,
    timeout: 30_000,
  },
  projects: [
    {
      name: "chromium-375x667",
      use: { ...devices["Desktop Chrome"], ...mobile(375, 667), browserName: "chromium", launchOptions: { args: chromiumArgs } },
    },
    {
      name: "chromium-390x844",
      use: { ...devices["Desktop Chrome"], ...mobile(390, 844), browserName: "chromium", launchOptions: { args: chromiumArgs } },
    },
    {
      name: "chromium-430x932",
      use: { ...devices["Desktop Chrome"], ...mobile(430, 932), browserName: "chromium", launchOptions: { args: chromiumArgs } },
    },
    {
      name: "chromium-768x1024",
      use: { ...devices["Desktop Chrome"], browserName: "chromium", viewport: { width: 768, height: 1024 }, launchOptions: { args: chromiumArgs } },
    },
    {
      name: "chromium-1920x1080",
      use: { ...devices["Desktop Chrome"], browserName: "chromium", viewport: { width: 1920, height: 1080 }, launchOptions: { args: chromiumArgs } },
    },
    {
      name: "firefox-390x844",
      use: {
        ...devices["Desktop Firefox"],
        browserName: "firefox",
        viewport: { width: 390, height: 844 },
        launchOptions: process.env.PLAYWRIGHT_FIREFOX_EXECUTABLE
          ? { executablePath: process.env.PLAYWRIGHT_FIREFOX_EXECUTABLE }
          : {},
      },
    },
    {
      name: "webkit-390x844",
      use: { ...devices["Desktop Safari"], browserName: "webkit", viewport: { width: 390, height: 844 }, hasTouch: true },
    },
  ],
});
