import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["scripts/acceptance/chat-speech-*.acceptance.ts", "scripts/acceptance/native-chat-speech-stop-ack.acceptance.ts"]
  }
});
