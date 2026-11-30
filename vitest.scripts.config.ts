import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['scripts/**/*.script.ts'],
    testTimeout: 0,
    hookTimeout: 0,
  },
})
