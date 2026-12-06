import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["scripts/acceptance/android-camera-owner.acceptance.mjs"]
  }
});
