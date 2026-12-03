import { defineConfig } from 'vite'

export default defineConfig({
  server: { port: 5173 },
  build: { target: 'es2022', sourcemap: true },
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['test/browser/**', 'node_modules/**'],
    environment: 'node',
  },
})
