import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["scripts/acceptance/ios-camera-session.acceptance.mjs"],
    testTimeout: 30_000
  }
});
