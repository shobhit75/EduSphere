import { defineConfig } from '@playwright/test';
import dotenv from 'dotenv';
import { resolve } from 'node:path';

const workspaceDirectory = process.cwd();
const normalizedWorkspaceDirectory = workspaceDirectory.replace(/\\/g, '/');
const repositoryDirectory = normalizedWorkspaceDirectory.endsWith('/apps/web')
  ? resolve(workspaceDirectory, '../..')
  : workspaceDirectory;

dotenv.config({ path: resolve(repositoryDirectory, '.env') });

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  timeout: 240_000,
  expect: { timeout: 15_000 },
  reporter: [['list'], ['html', { outputFolder: 'playwright-report', open: 'never' }]],
  outputDir: 'test-results',
  use: {
    baseURL: 'http://localhost:3000',
    browserName: 'chromium',
    headless: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    actionTimeout: 15_000,
  },
  webServer: [
    {
      command: 'npm --prefix ../.. run start --workspace @edusphere/api',
      url: 'http://localhost:4000/api/v1/health/ready',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
    {
      command: 'npm --prefix ../.. run start --workspace @edusphere/web',
      url: 'http://localhost:3000/login',
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
    },
  ],
});
