import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
const {outputFiles}=await build({entryPoints:['src/lib/output-names.ts'],bundle:true,platform:'node',format:'esm',write:false})
const {makeNamer,framePattern,splitPattern,uniqueNames,sampleNames,inspectDirectory,requireVacant,frameExtension}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
const signal=new AbortController().signal
const render=(template)=>makeNamer('片 名.mp4',template,'jpg')(1.25,3)

test('preserves defaults, timestamp carry and index width',()=>{
  assert.equal(render(framePattern),'片_名_0-00-01-250.jpg')
  assert.equal(makeNamer('a.mov',splitPattern,'mp4')(3,999),'a_part_1000.mp4')
  assert.equal(makeNamer('x','{0001}_{time}','png')(59.9999,4),'0005_0-01-00.png')
  assert.equal(frameExtension('image/webp'),'webp')
})
test('rejects paths, device names, invalid placeholders and overlong names',()=>{
  for(const pattern of ['','../a','A\\b','a|b','CON','com1.log','NUL ','{bad}','{001','a:1','a.','片'.repeat(86),'／a'])
    assert.throws(()=>render(pattern),pattern)
})
test('rejects case and normalization collisions',()=>{
  for(const pair of [['a','A'],['é','e\u0301'],['x','x']])assert.throws(()=>uniqueNames(pair),/重复/)
})
test('shows up to the first and last three slots without repetition',()=>{
  assert.deepEqual(sampleNames([1,2,3,4,5,6,7,8]),[1,2,3,'…',6,7,8])
  assert.deepEqual(sampleNames([1,2,3]),[1,2,3])
})
test('directory scan only leaves exact resume files to the journal',async()=>{
  const dir={async *values(){yield {kind:'file',name:'A.jpg'};yield {kind:'directory',name:'d.jpg'}}}
  await inspectDirectory(dir,['A.jpg'],true,signal)
  for(const [name,resume] of [['a.jpg',true],['A.jpg',false],['d.jpg',true]])
    await assert.rejects(inspectDirectory(dir,[name],resume,signal),/同名/)
})
test('recheck rejects late arrivals and permission errors without creating anything',async()=>{
  const dir={async getFileHandle(name,opts){assert.equal(opts,undefined);if(name!=='exists')throw new DOMException('denied',name)}}
  await requireVacant(dir,'NotFoundError',signal)
  await assert.rejects(requireVacant(dir,'exists',signal),/已存在/)
  await assert.rejects(requireVacant(dir,'TypeMismatchError',signal),/已存在/)
  await assert.rejects(requireVacant(dir,'NotAllowedError',signal),/denied/)
})
