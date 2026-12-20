// Transformers.js points onnxruntime-web at a public CDN when no path is set.
// The production build publishes the same locked runtime files beside the
// transcribe Worker, so inference does not depend on that third-party host.
const FILE='ort-wasm-simd-threaded.asyncify';
const DIRECTORY='../ort/';
export interface OrtRuntimePaths {mjs:string;wasm:string}
/**
 * Replace only the upstream asyncify default with same-origin files. The legacy
 * non-asyncify Safari fallback and any explicit user configuration are kept.
 * `workerUrl` is the transcribe Worker's own module URL.
 */
export function localOrtPaths(current:unknown,workerUrl:string):OrtRuntimePaths|undefined{
 const mjs=(current as {mjs?:unknown}|null|undefined)?.mjs;
 if(typeof mjs!=='string'||!mjs.endsWith(`/${FILE}.mjs`))return undefined;
 const base=new URL(DIRECTORY,workerUrl).href;
 return {mjs:base+FILE+'.mjs',wasm:base+FILE+'.wasm'};
}
