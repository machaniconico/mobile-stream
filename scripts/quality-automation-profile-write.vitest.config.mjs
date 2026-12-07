import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["scripts/acceptance/quality-automation-profile-write.acceptance.ts"],
  },
});
