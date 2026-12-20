import { defineConfig } from 'tsdown'

/** Build the FORGE Code Graph service and its standalone Tree-sitter WASM parse worker. */
export default defineConfig(({ env }) => env?.DSH_BUILD_FACE === 'client' ? [] : [
  {
    entry: ['lib/types/index.js'],
    outDir: 'lib',
    format: ['esm'],
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
  },
  {
    entry: { worker: 'lib/types/worker/parse-worker.js' },
    // Keep external packages bundled cleanly inside the worker while leaving node:* and web-tree-sitter loadable.
    deps: { alwaysBundle: [/^@deepseek-ai\//] },
    outDir: 'lib',
    format: ['cjs'],
    platform: 'node',
    target: 'es2024',
    fixedExtension: false,
    dts: false,
    clean: false,
  },
])
