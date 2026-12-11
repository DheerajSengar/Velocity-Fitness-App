import { defineConfig } from 'vitest/config';

// Only pure logic is tested here (no React Native / Expo native modules are imported by these files).
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
  },
});
