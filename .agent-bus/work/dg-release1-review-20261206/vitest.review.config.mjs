import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
const work = '.agent-bus/work/dg-release1-review-20261206';
export default defineConfig({
  test: { environment: 'node', include: [work + '/route-review.test.mjs'], testTimeout: 30000, fileParallelism: false },
  resolve: { alias: { '@': resolve(process.env.REVIEW_BASELINE ? work + '/baseline/src' : 'src') } },
});
