import { defineConfig } from "vitest/config";

export default defineConfig({
  // tsconfig keeps JSX as written for Next.js, so tests compile it here.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.{ts,tsx}"],
    setupFiles: ["tests/setup.ts"],
  },
});
