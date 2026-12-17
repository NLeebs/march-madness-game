import { defineConfig } from "vitest/config";
import tsconfigPaths from "vite-tsconfig-paths";

export default defineConfig({
  // tsconfig's jsx: "preserve" is for Next; Vite's compiler would pass the JSX through untouched.
  oxc: { jsx: { runtime: "automatic" } },
  test: {
    globals: true,
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "tests/**/*.test.ts", "tests/**/*.test.tsx"],
    exclude: [
      "node_modules",
      "e2e/**",
      "dist",
      "data-scraping",
      "**/*.config.js",
      "**/*.config.ts",
      "src/components/Add-To-Firebase/Team-Stats-URL-Objects",
    ],
    environment: "jsdom",
    setupFiles: ["./src/test-setup.ts"],
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      reportsDirectory: "./coverage",
      include: [
        "app/**/*.ts",
        "app/**/*.tsx",
        "application/**/*.ts",
        "src/**/*.ts",
        "src/**/*.tsx",
      ],
      exclude: [
        "**/*.config.js",
        "**/*.config.ts",
        "**/index.ts",
        "src/components/Add-To-Firebase/Team-Stats-URL-Objects/**",
      ],
    },
  },
  plugins: [tsconfigPaths()],
});
