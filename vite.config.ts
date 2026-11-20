import { cloudflare } from '@cloudflare/vite-plugin'
import { svelte } from '@sveltejs/vite-plugin-svelte'
import { execSync } from 'node:child_process'
import { defineConfig } from 'vite'
import pkg from './package.json' with { type: 'json' }

const gitHash = execSync('git rev-parse --short HEAD').toString().trim()

export default defineConfig({
  plugins: [svelte(), cloudflare()],
  define: { __APP_VERSION__: JSON.stringify(`${pkg.version}-${gitHash}`) },
  build: {
    // Shiki grammars are code-split into their own chunks; they are large by
    // nature and the warning is pure noise here.
    chunkSizeWarningLimit: 1500,
  },
  // @jsquash/webp's emscripten glue locates its wasm file with
  // `new URL('*.wasm', import.meta.url)`; esbuild's dev-time pre-bundling
  // does not preserve that pattern, so the dependency is excluded from it.
  optimizeDeps: { exclude: ['@jsquash/webp'] },
  // @jsquash/webp's `encode()` dynamically imports the SIMD or non-SIMD codec
  // glue depending on feature detection; that code-splitting only works
  // inside an ES module worker, not Vite's default classic/IIFE format.
  worker: { format: 'es' },
})
