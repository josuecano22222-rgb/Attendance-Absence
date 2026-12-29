import { defineConfig } from '@playwright/test';

// E2E runs the built Electron app (dist/) against a throwaway profile. Run with `npm run e2e` (uses xvfb on Linux).
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 180_000,
  expect: { timeout: 15_000 },
  workers: 1,
  reporter: [['list']],
  use: { trace: 'off' },
});
