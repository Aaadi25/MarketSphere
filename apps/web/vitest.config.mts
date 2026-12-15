import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({
  oxc: { jsx: { runtime: "automatic" } },
  resolve: { alias: { "@": fileURLToPath(new URL("./", import.meta.url)) } },
  test: { environment: "jsdom", include: ["tests/**/*.test.tsx"], reporters: ["default", "junit"], outputFile: { junit: "./test-results/junit.xml" } },
});
