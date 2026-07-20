import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["typescript/tests/**/*.test.ts"],
    exclude: ["typescript/tests/e2e/**"],
  },
});
