import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";
export default defineConfig({
  test: { environment: "node", include: ["review/dg-review2-20261121/**/*.test.mjs"] },
  resolve: { alias: { "@": fileURLToPath(new URL("../../src", import.meta.url)) } },
});
