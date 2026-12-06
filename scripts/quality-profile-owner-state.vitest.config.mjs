import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["scripts/acceptance/quality-profile-owner-state.acceptance.ts"],
  },
});
