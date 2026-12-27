import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
const {outputFiles}=await build({entryPoints:['src/lib/export-check.ts'],bundle:true,platform:'node',format:'esm',write:false})
const {exportCheck,readAccess}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
const media={name:'a.mp4',videoTracks:1,audioTracks:1,otherTracks:0,width:1920,height:1080,duration:120,size:2e9,hasDecodableVideo:true}
const base={media,split:false,targetBytes:4e9,minutes:null,parts:1,plannedBytes:null,frameCount:30,start:0,end:120,interval:4,width:1920,strategy:'interval',deduplicate:false,resume:false,access:'unknown',folder:'',picker:true,canvas:true,locks:true,nameError:'',planError:''}
const check=overrides=>exportCheck({...base,...overrides})
const targets=overrides=>check(overrides).issues.map(x=>x.target)
test('no picker: keep 30 downloads but block 31 and split',()=>{
  assert.deepEqual(targets({picker:false}),[])
  assert.deepEqual(targets({picker:false,frameCount:31}),['interval'])
  assert.deepEqual(targets({picker:false,split:true}),['folder'])
})
test('split does not require a decoder, rejects extra tracks and unsupported containers',()=>{
  const noCodec={...media,hasDecodableVideo:false}
  assert.deepEqual(targets({media:noCodec,split:true,canvas:false}),[])
  assert.deepEqual(targets({media:noCodec}),['source'])
  for(const props of [{videoTracks:2},{audioTracks:2},{otherTracks:1},{name:'a.mkv'}])
    assert.deepEqual(targets({media:{...media,...props},split:true}),['source'])
})
test('estimates distinguish source bytes from planned bytes and uncompressed pixels',()=>{
  assert.match(check({split:true}).size,/2.00 GB/)
  assert.match(check({split:true,plannedBytes:5000}).size,/5.00 KB/)
  assert.match(check({strategy:'keyframes'}).count,/待扫描/)
  assert.match(check({}).size,/8.29 MB/)
})
test('range, resolution, plan and resume blockers point to controls',()=>{
  assert.deepEqual(targets({end:0,frameCount:0}),['range'])
  assert.deepEqual(targets({frameCount:0}),['interval'])
  assert.deepEqual(targets({width:0,media:{...media,width:9000,height:5000}}),['width'])
  assert.deepEqual(targets({split:true,minutes:0,planError:'bad'}),['split','plan'])
  assert.deepEqual(targets({resume:true,deduplicate:true,locks:false}),['strategy','resume'])
  assert.deepEqual(targets({nameError:'invalid',folder:'x',access:'denied'}),['naming','folder'])
})
test('permission checks never prompt and missing API stays unknown',async()=>{
  let requests=0
  const folder={requestPermission(){requests++},queryPermission:async({mode})=>mode==='readwrite'?'prompt':'granted'}
  assert.equal(await readAccess(folder),'prompt')
  assert.deepEqual(targets({access:'prompt',folder:'x'}),[])
  assert.equal(await readAccess({}),'unknown')
  assert.equal(await readAccess({queryPermission(){throw Error('no')}}),'unknown')
  assert.equal(requests,0)
})
