import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  test: {
    environment: "node",
    include: ["review/dg-review-20261121/route-review.test.ts"],
    testTimeout: 20_000,
  },
  resolve: { alias: { "@": fileURLToPath(new URL("../../src", import.meta.url)) } },
});
