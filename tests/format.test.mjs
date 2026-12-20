import test from 'node:test'
import assert from 'node:assert/strict'
import { build } from 'esbuild'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { planGroups } from '../src/lib/planning.mjs'
const dir=await mkdtemp(join(tmpdir(),'frameslice-format-'))
const out=join(dir,'format.mjs')
await build({entryPoints:['src/lib/format.ts'],bundle:true,platform:'node',format:'esm',outfile:out})
const {MIN_SPLIT_BYTES,sizeToBytes,minSplitSize,isValidSplitSize}=await import(pathToFileURL(out).href)
await rm(dir,{recursive:true,force:true})

test('a split target stored in bytes and restored in GB reproduces the same bytes', () => {
  // Floor turned 0.06255 GB into 62549999, and restoring 62549999 / 1e9 lost another byte, so resume refused the session.
  assert.equal(sizeToBytes(0.06255,'GB'),62550000)
  for (const unit of ['GB','GiB']) {
    for (const size of [0.034,0.06255,0.1,1.005,2.3,7.125,12.3456789,99.99,1024]) {
      const bytes=sizeToBytes(size,unit)
      assert.ok(Number.isSafeInteger(bytes))
      assert.equal(sizeToBytes(bytes/(unit==='GiB'?1024**3:1e9),unit),bytes,`${size} ${unit}`)
    }
  }
})

test('the smallest value a size field accepts also passes planner validation', () => {
  for (const unit of ['GB','GiB']) {
    const min=minSplitSize(unit)
    assert.equal(isValidSplitSize(min,unit),true,`${unit} minimum is valid`)
    assert.equal(sizeToBytes(min,unit)>=MIN_SPLIT_BYTES,true)
    // The decimal minimum is exact; the binary field keeps its readable 0.032 GiB step.
    if(unit==='GB')assert.ok(sizeToBytes(min,unit)-MIN_SPLIT_BYTES<1,`${unit} minimum is not padded`)
    // 0.032 GB is 32,000,000 bytes, below the 32 MiB the planner requires.
    assert.equal(isValidSplitSize(0.032,'GB'),false)
    assert.equal(isValidSplitSize(0.032,'GiB'),true)
    assert.equal(isValidSplitSize(Number.NaN,'GB'),false)
    assert.throws(()=>planGroups([],sizeToBytes(0.032,'GB')))
    assert.deepEqual(planGroups([],sizeToBytes(min,unit)),[])
  }
})
