import { defineConfig } from 'vitest/config';

// Unit tests for the server-side Gemini handler only. Playwright e2e tests in tests/ are run separately.
export default defineConfig({
  test: {
    include: ['server/**/*.test.ts'],
    environment: 'node',
  },
});
