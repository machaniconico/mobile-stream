import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["scripts/acceptance/native-face-tracking-*.acceptance.ts"]
  }
});
