import test from 'node:test'
import assert from 'node:assert/strict'
import {build} from 'esbuild'
const {outputFiles}=await build({entryPoints:['src/lib/output-presets.ts'],bundle:true,platform:'node',format:'esm',write:false})
const {readPresets,changePreset,normalizeSettings,presetPrefix,describeSettings}=await import('data:text/javascript;base64,'+Buffer.from(outputFiles[0].contents).toString('base64'))
const split={mode:'split',strategy:'size',size:4,unit:'GiB',minutes:10,verification:'deep'}
const frames={mode:'frames',strategy:'sharpest',interval:2,format:'image/webp',width:1280,quality:.8,deduplicate:true,candidates:4,sharpness:0,threshold:.4}
function example(){
  const map=new Map()
  const storage={key:i=>[...map.keys()][i],get length(){return map.size},getItem:k=>map.get(k),setItem:(k,v)=>map.set(k,v),removeItem:k=>map.delete(k)}
  const create=(name,settings=split)=>changePreset(storage,{type:'create',name,settings})
  return {storage,map,create,items:()=>readPresets(storage).items}
}
test('presets exclude media, access handles, timestamps and manual cuts',()=>{
  const {create,items}=example()
  create('  我的配置 ',{...split,path:'private',folder:{},manualCuts:[1,2],resumeId:'id'})
  create('截图',{...frames,frameStart:42,frameEnd:78})
  assert.deepEqual(items().find(p=>p.name==='我的配置').settings,split)
  assert.deepEqual(items().find(p=>p.name==='截图').settings,frames)
})
test('output bounds, enum values and non-finite numbers fail closed',()=>{
  for(const bad of [{size:.001},{unit:'MB'},{size:Infinity},{size:1e19},{verification:'none'},{strategy:'other'},{minutes:0}])
    assert.equal(normalizeSettings({...split,...bad}),null)
  for(const bad of [{candidates:2.5},{candidates:13},{threshold:NaN},{width:768},{format:'toString'},{interval:0},{deduplicate:1},{quality:1.1},{sharpness:-1}])
    assert.equal(normalizeSettings({...frames,...bad}),null)
  assert.equal(normalizeSettings({...split,size:.032,unit:'GB'}),null)
  assert.ok(normalizeSettings({...split,size:.032,unit:'GiB'}))
})
test('bounded names and case-insensitive uniqueness are scoped by tool',()=>{
  const {create,items}=example()
  create('Draft')
  assert.throws(()=>create(' draft '),/同名/)
  assert.throws(()=>create('  '))
  assert.throws(()=>create('a'.repeat(33)))
  create('Draft',frames)
  assert.equal(items().length,2)
})
test('a stale rename or delete cannot replace a newer record',()=>{
  const {create,items,storage}=example()
  create('first')
  const item=items()[0]
  create('second')
  changePreset(storage,{type:'rename',item,name:'renamed'})
  for(const type of ['delete','rename'])assert.throws(()=>changePreset(storage,{type,item,name:'stale'}),/其他标签页/)
  changePreset(storage,{type:'delete',item:items().find(p=>p.id===item.id)})
  assert.deepEqual(items().map(p=>p.name),['second'])
})
test('bad records and future schemas are left intact',()=>{
  const {create,storage,map}=example()
  map.set('unrelated','{}')
  map.set(presetPrefix+'broken','{')
  map.set(presetPrefix+'future',JSON.stringify({version:2,name:'test',settings:split}))
  create('valid')
  assert.equal(readPresets(storage).skipped,2)
  assert.equal(map.size,4)
})
test('failed writes do not signal success or remove previous settings',()=>{
  const {storage,create,items}=example()
  create('saved')
  storage.setItem=()=>{throw new Error('quota')}
  assert.throws(()=>create('lost'),/quota/)
  assert.equal(items().length,1)
})
test('summaries distinguish size units, verification and image formats',()=>{
  assert.match(describeSettings(split),/4 GiB.*深度/)
  assert.match(describeSettings(frames),/WebP.*80%.*去重/)
  assert.doesNotMatch(describeSettings({...frames,format:'image/png'}),/%/)
})
