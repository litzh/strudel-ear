// Inline the pattern Worker and the instrument bank once for the offline judge.
import { build } from 'vite'
import { resolve } from 'node:path'
await build({
  configFile: false,
  publicDir: false,
  logLevel: 'warn',
  build: {
    outDir: process.argv[2],
    emptyOutDir: false,
    minify: false,
    lib: { entry: resolve('src/harness-entry.ts'), formats: ['es'], fileName: () => 'harness.js' },
  },
})
