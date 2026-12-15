import { defineConfig } from 'vitest/config';
export default defineConfig({
  test: {
    env: { NODE_ENV: 'test', DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://ms:ms@localhost:5432/marketsphere_test', AI_PROVIDER: 'mock' },
    fileParallelism: false, testTimeout: 20000, hookTimeout: 30000,
    reporters: ['default', 'junit'], outputFile: { junit: './test-results/junit.xml' },
  },
});
