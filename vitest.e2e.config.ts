import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["typescript/tests/e2e/**/*.e2e.test.ts"],
    testTimeout: 300_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    sequence: { concurrent: false },
  },
});
