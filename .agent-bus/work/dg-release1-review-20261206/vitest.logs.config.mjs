import { defineConfig } from 'vitest/config';
import { resolve } from 'node:path';
export default defineConfig({ test:{ environment:'node', include:['.agent-bus/work/dg-release1-review-20261206/log-audit.test.mjs'] },resolve:{alias:{'@':resolve('src')}} });
