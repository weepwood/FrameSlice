import {describe,expect,it} from 'vitest'
import {localOrtPaths} from './ort-runtime'

const worker='https://weepwood.github.io/FrameSlice/caption/assets/transcribe.worker-abc123.js'
const cdn='https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.0/dist/'

describe('localOrtPaths',()=>{
 it('points the asyncify default at the files published beside the Worker',()=>{
  const current={mjs:cdn+'ort-wasm-simd-threaded.asyncify.mjs',wasm:cdn+'ort-wasm-simd-threaded.asyncify.wasm'}
  expect(localOrtPaths(current,worker)).toEqual({
   mjs:'https://weepwood.github.io/FrameSlice/caption/ort/ort-wasm-simd-threaded.asyncify.mjs',
   wasm:'https://weepwood.github.io/FrameSlice/caption/ort/ort-wasm-simd-threaded.asyncify.wasm',
  })
 })
 it('keeps the legacy Safari fallback, explicit settings and unset paths',()=>{
  expect(localOrtPaths({mjs:cdn+'ort-wasm-simd-threaded.mjs',wasm:cdn+'ort-wasm-simd-threaded.wasm'},worker)).toBeUndefined()
  expect(localOrtPaths('/custom/dir/',worker)).toBeUndefined()
  expect(localOrtPaths(undefined,worker)).toBeUndefined()
  expect(localOrtPaths({mjs:new URL(cdn+'ort-wasm-simd-threaded.asyncify.mjs')},worker)).toBeUndefined()
 })
 it('does not follow a similarly named directory',()=>{
  expect(localOrtPaths({mjs:'https://evil.example/ort-wasm-simd-threaded.asyncify.mjsx'},worker)).toBeUndefined()
 })
})
