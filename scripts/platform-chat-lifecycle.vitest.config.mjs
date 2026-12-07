import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["scripts/acceptance/platform-chat-lifecycle.acceptance.ts"],
  },
});
