import { configDefaults, defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  worker: { format: "es" },
  build: {
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("/node_modules/react") || id.includes("/node_modules/react-dom")) {
            return "react";
          }
          if (id.includes("/src/domain/vrmRuntime")) {
            return "vrm-runtime";
          }
          if (id.includes("/src/domain/streamSessionSummary")) {
            return "stream-session-summary";
          }
          if (id.includes("/src/domain/streamValidationEvidence")) {
            return "stream-validation-evidence";
          }
          return undefined;
        }
      }
    }
  },
  test: {
    environment: "node",
    globals: true,
    exclude: [...configDefaults.exclude, "scripts/native-ios-layered-rig-package-contract.test.mjs"],
    fileParallelism: false,
    testTimeout: 15_000
  }
});
