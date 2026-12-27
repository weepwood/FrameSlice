import {isValidSplitSize, sizeToBytes} from './format'
import type {FrameFormat, FrameStrategy, FrameWidth} from './frames'

export type OutputSettings =
  | {mode:'split'; strategy:'size'|'duration'; size:number; unit:'GB'|'GiB'; minutes:number; verification:'quick'|'deep'}
  | {mode:'frames'; strategy:FrameStrategy; interval:number; format:FrameFormat; width:FrameWidth;
     quality:number; deduplicate:boolean; candidates:number; sharpness:number; threshold:number}

export interface Preset {id:string; name:string; settings:OutputSettings}
export const presetPrefix='frameslice.output-preset.'
const strategies={interval:'定时抽帧', sharpest:'最清晰帧', scene:'场景变化', keyframes:'关键帧'}
const formats={'image/jpeg':'JPEG','image/png':'PNG','image/webp':'WebP'}

function between(n:unknown,min:number,max:number):n is number {
  return typeof n==='number' && Number.isFinite(n) && n>=min && n<=max
}

// Rebuild the object instead of copying arbitrary persisted properties into application state.
export function normalizeSettings(value:unknown):OutputSettings | null {
  if(!value || typeof value!=='object')return null
  const v=value as Record<string,unknown>
  if(v.mode==='split'){
    const {strategy,size,unit,minutes,verification}=v
    if((strategy!=='size' && strategy!=='duration') || (unit!=='GB' && unit!=='GiB') ||
      typeof size!=='number' || !isValidSplitSize(size,unit) || !Number.isSafeInteger(sizeToBytes(size,unit)) ||
      !between(minutes,.01,100000) || (verification!=='quick' && verification!=='deep'))return null
    return {mode:'split',strategy,size,unit,minutes,verification}
  }
  if(v.mode==='frames'){
    const {strategy,interval,format,width,quality,deduplicate,candidates,sharpness,threshold}=v
    if(typeof strategy!=='string' || !Object.hasOwn(strategies,strategy) ||
      !between(interval,.1,36000) || typeof format!=='string' || !Object.hasOwn(formats,format) ||
      (width!==0 && width!==1280 && width!==1920 && width!==3840) || !between(quality,.5,1) ||
      typeof deduplicate!=='boolean' || !between(candidates,1,12) || !Number.isInteger(candidates) ||
      !between(sharpness,0,260100) || !between(threshold,0,1))return null
    return {mode:'frames',strategy:strategy as FrameStrategy,interval,format:format as FrameFormat,
      width,quality,deduplicate,candidates,sharpness,threshold}
  }
  return null
}

export function describeSettings(p:OutputSettings){
  if(p.mode==='split')return [
    p.strategy==='size'?p.size+' '+p.unit:p.minutes+' 分钟',
    p.verification==='deep'?'逐包深度校验':'快速校验',
  ].join(' · ')
  return [strategies[p.strategy],p.interval+' 秒',formats[p.format],
    p.width?p.width+' px':'原始尺寸',p.format!=='image/png'?Math.round(p.quality*100)+'%':'',
    p.deduplicate?'去重':'',p.strategy==='sharpest'?p.candidates+' 帧候选，清晰度 ≥ '+p.sharpness:'',
    p.strategy==='scene'?'阈值 '+p.threshold:''].filter(Boolean).join(' · ')
}

function cleanName(name:unknown){
  if(typeof name!=='string')return ''
  const n=name.trim().normalize('NFC')
  return n.length<=32 && !/[\u0000-\u001f]/.test(n)?n:''
}
export function readPresets(storage:Storage){
  const items:Preset[]=[]
  let skipped=0
  for(let i=0;i<storage.length;i++){
    const key=storage.key(i)
    if(!key?.startsWith(presetPrefix))continue
    const raw=storage.getItem(key)
    if(!raw)continue
    let record
    try{record=JSON.parse(raw)}catch{skipped++;continue}
    const name=cleanName(record?.name)
    const settings=normalizeSettings(record?.settings)
    const id=key.slice(presetPrefix.length)
    if(!id || record?.version!==1 || !name || !settings){skipped++;continue}
    items.push({id,name,settings})
  }
  return {items:items.sort((a,b)=>a.name.localeCompare(b.name,'zh-CN',{numeric:true})),skipped}
}

export type Change = {type:'create';name:string;settings:OutputSettings}
  | {type:'rename';item:Preset;name:string} | {type:'delete';item:Preset}

// Each entry has its own key so a stale tab never replaces the whole collection.
export function changePreset(storage:Storage,change:Change){
  const {items}=readPresets(storage)
  if(change.type!=='create'){
    const saved=items.find(p=>p.id===change.item.id)
    if(!saved || saved.name!==change.item.name ||
       JSON.stringify(saved.settings)!==JSON.stringify(change.item.settings))
      throw new Error('其他标签页已修改此预设，请重新选择。')
    if(change.type==='delete'){
      storage.removeItem(presetPrefix+saved.id)
      return
    }
  }
  const name=cleanName(change.name)
  const settings=normalizeSettings(change.type==='create'?change.settings:change.item.settings)
  if(!name)throw new Error('请输入 1 至 32 个字符的预设名称。')
  if(!settings)throw new Error('请先检查输出参数。')
  const id=change.type==='create'?crypto.randomUUID():change.item.id
  if(items.some(p=>p.id!==id && p.settings.mode===settings.mode && p.name.toLowerCase()===name.toLowerCase()))
    throw new Error('该工作区已有同名预设。')
  storage.setItem(presetPrefix+id,JSON.stringify({version:1,name,settings}))
}
