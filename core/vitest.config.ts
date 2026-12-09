import { defineConfig } from 'vitest/config'

// Tests sit beside the code (src/**/*.test.ts). core/test/ holds the scaffold's geo test until the
// core-parity task moves it into src/geo/.
export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
  },
})
