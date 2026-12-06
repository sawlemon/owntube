import { defineConfig, devices } from "@playwright/test";

/**
 * Device matrix for e2e/ui-devices.spec.ts: the same UI checks on Mac, iPad,
 * iPhone and Android, portrait and landscape. Needs a running app + gateway
 * with registration open (each test signs up its own throwaway account).
 *
 *   PLAYWRIGHT_BASE_URL=http://127.0.0.1:3000 pnpm test:e2e:devices
 */
const portrait = (name: keyof typeof devices) => devices[name];
const landscape = (name: keyof typeof devices) =>
  devices[`${name} landscape` as keyof typeof devices];

export default defineConfig({
  testDir: "./e2e",
  testMatch: "ui-devices.spec.ts",
  fullyParallel: true,
  workers: process.env.CI ? 2 : 4,
  timeout: 90_000,
  retries: process.env.CI ? 1 : 0,
  reporter: [["list"]],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL ?? "http://127.0.0.1:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [
    {
      name: "mac-safari",
      use: {
        ...devices["Desktop Safari"],
        viewport: { width: 1512, height: 857 },
      },
    },
    {
      name: "mac-chrome-small",
      use: {
        ...devices["Desktop Chrome"],
        viewport: { width: 1024, height: 700 },
      },
    },
    { name: "ipad-portrait", use: portrait("iPad Pro 11") },
    { name: "ipad-landscape", use: landscape("iPad Pro 11") },
    { name: "ipad-mini-portrait", use: portrait("iPad Mini") },
    { name: "iphone-portrait", use: portrait("iPhone 15 Pro") },
    { name: "iphone-landscape", use: landscape("iPhone 15 Pro") },
    { name: "iphone-se", use: portrait("iPhone SE") },
    { name: "android-portrait", use: portrait("Pixel 7") },
    { name: "android-landscape", use: landscape("Pixel 7") },
  ],
});
