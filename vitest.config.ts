import { defineConfig } from 'vitest/config';

// Unit tests for the server-side Gemini handler and the browser client wrapper.
// Playwright e2e tests in tests/ are run separately.
export default defineConfig({
  test: {
    include: ['server/**/*.test.ts', 'services/**/*.test.ts'],
    environment: 'node',
  },
});
