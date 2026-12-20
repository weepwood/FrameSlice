import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { defineConfig, type Plugin } from 'vitest/config'

// The ONNX WASM runtime that ships with the locked onnxruntime-web release.
// Library mode inlines every referenced asset into the Worker bundle, so these
// files are published beside it instead and located by transcribe.worker.ts.
// The package "exports" map does not expose dist/, so read it from node_modules.
const ORT_RUNTIME = ['ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm']

function ortRuntimeAssets(): Plugin {
  let root = ''
  return {
    name: 'frameslice:ort-runtime-assets',
    apply: 'build',
    configResolved(config) { root = config.root },
    generateBundle() {
      if (this.environment.config.isWorker) return
      for (const name of ORT_RUNTIME) {
        this.emitFile({
          type: 'asset',
          fileName: `ort/${name}`,
          source: readFileSync(resolve(root, 'node_modules/onnxruntime-web/dist', name)),
        })
      }
    },
  }
}

// A library build lets Vue host the complete React editor in the same DOM
// document, without an iframe or navigation to a new page.
export default defineConfig({
  base: '/FrameSlice/caption/',
  plugins: [react(), ortRuntimeAssets()],
  resolve: {
    // The bundled onnxruntime-web entry embeds a 27 MB WASM twice; the
    // external-WASM entry loads it on demand from the published files above.
    conditions: ['onnxruntime-web-use-extern-wasm'],
  },
  // In library mode Vite deliberately leaves process.env.NODE_ENV in some
  // bundled dependencies. Resolve it for the browser-only React island.
  define: { 'process.env.NODE_ENV': JSON.stringify('production') },
  build: {
    target: 'es2022',
    outDir: '../../dist/caption',
    emptyOutDir: true,
    lib: {
      entry: 'src/embed.tsx',
      formats: ['es'],
      fileName: () => 'caption-workspace.js',
      cssFileName: 'caption-workspace',
    },
  },
  worker: { format: 'es' },
  optimizeDeps: { exclude: ['@huggingface/transformers', '@ffmpeg/ffmpeg', '@ffmpeg/util'] },
  test: { include: ['src/**/*.test.ts'] },
})
