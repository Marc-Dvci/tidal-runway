import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["engine/**/*.test.ts"],
    testTimeout: 5000,
    sequence: { shuffle: true },
    coverage: {
      include: ["engine/planner.ts", "engine/funding.ts", "engine/payday.ts"],
      reporter: ["text", "json-summary"],
      thresholds: { lines: 95, branches: 95 },
    },
  },
});
