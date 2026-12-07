import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // The 2 000-note perf budgets measure wall time; competing workers pushed
    // legitimate runs over the bar (624 ms against a 600 ms budget).
    fileParallelism: false,
  },
});
