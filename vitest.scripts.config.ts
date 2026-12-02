import { defineConfig } from 'vitest/config'
// `npm run evaluate` runs only the evaluation script. The tuning diagnosis has
// its own config: vitest.diagnosis.config.ts.
export default defineConfig({
  test: {
    include: ['scripts/evaluate.script.ts'],
    testTimeout: 0,
    hookTimeout: 0,
  },
})
