import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({
  resolve: { alias: {
    "@": path.resolve(__dirname, "src"),
    "@medora/contracts": path.resolve(__dirname, "../../packages/contracts/src/index.ts"),
    "@medora/design-system": path.resolve(__dirname, "../../packages/design-system/src/index.ts"),
    "@medora/medical-policy": path.resolve(__dirname, "../../packages/medical-policy/src/index.ts"),
  } },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
