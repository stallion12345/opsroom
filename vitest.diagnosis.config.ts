import { defineConfig } from 'vitest/config'
// Run the tuning diagnosis with:
//   npx vitest run --config vitest.diagnosis.config.ts
export default defineConfig({
  test: {
    include: ['scripts/tune-diagnosis.script.ts'],
    testTimeout: 0,
    hookTimeout: 0,
  },
})
