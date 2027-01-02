import { defineConfig } from '@playwright/test';
import base from './playwright.config';

/** Pictures of pages for a person or a QA agent to look at. Not a test run: see tests/shots/review.spec.ts. */
export default defineConfig({
  ...base,
  testDir: './tests/shots',
  projects: undefined,
  workers: 1,
  retries: 0,
  reporter: 'list',
});
