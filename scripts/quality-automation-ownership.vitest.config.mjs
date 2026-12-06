import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["scripts/acceptance/quality-automation-ownership.acceptance.ts"],
  },
});
