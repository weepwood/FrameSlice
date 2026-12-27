import type { VideoInfo } from './media'
import { humanBytes, MIN_SPLIT_BYTES } from './format'

export type Access = PermissionState | 'unknown' | 'checking'
export type CheckTarget = 'source'|'folder'|'split'|'range'|'interval'|'width'|'resume'|'naming'|'strategy'|'plan'
export interface ExportInputs {
  media:VideoInfo
  split:boolean
  targetBytes:number
  minutes:number|null
  parts:number
  plannedBytes:number|null
  frameCount:number
  start:number
  end:number
  interval:number
  width:number
  strategy:string
  deduplicate:boolean
  resume:boolean
  access:Access
  folder:string
  picker:boolean
  canvas:boolean
  locks:boolean
  nameError:string
  planError:string
}

export async function readAccess(folder:FileSystemDirectoryHandle):Promise<Access>{
  const h=folder as FileSystemDirectoryHandle & {queryPermission?:(opts:{mode:'readwrite'})=>Promise<PermissionState>}
  try{return await h.queryPermission?.({mode:'readwrite'}) ?? 'unknown'}
  catch{return 'unknown'}
}

export function exportCheck(x:ExportInputs){
  const m=x.media
  const issues:{target:CheckTarget;message:string}[]=[]
  const block=(target:CheckTarget,message:string)=>issues.push({target,message})
  const notes:string[]=[]
  const local=!!x.folder||x.picker
  let count='',size='',decoder=''
  if(x.split){
    decoder='无损封装，无需解码'
    if(!/\.(mp4|mov|m4v)$/i.test(m.name))block('source','请换用 MP4、M4V 或 MOV 视频。')
    if(m.videoTracks!==1||m.audioTracks>1||m.otherTracks)
      block('source','分割要求单视频轨、最多一条音轨，且无字幕或其他轨道。')
    if(!local)block('folder','当前浏览器不支持选择本地输出目录，无损分割需要桌面 Chrome / Edge。仍可查看媒体信息和分割规划。')
    if(x.minutes===null){
      if(!Number.isFinite(x.targetBytes)||x.targetBytes<MIN_SPLIT_BYTES)block('split','每份目标大小至少为 32 MiB。')
    }else if(!Number.isFinite(x.minutes)||x.minutes<0.01)block('split','每段时长至少为 0.01 分钟。')
    count=x.plannedBytes!==null?x.parts+' 段（已规划）':x.parts?'约 '+x.parts+' 段':'待规划'
    size='约 '+humanBytes(x.plannedBytes??m.size)
    notes.push(x.plannedBytes===null?'按源文件大小估算，实际分段取决于关键帧。':'按计划内媒体包估算，未计封装开销。')
    if(x.planError)block('plan','分割规划失败，请调整参数后重新预览。')
  }else{
    decoder=m.hasDecodableVideo?'支持解码':'无法解码'
    if(!m.hasDecodableVideo)block('source','当前浏览器无法解码此视频，可换用 H.264 视频。')
    if(!x.canvas)block('source','浏览器不支持 OffscreenCanvas，请更换浏览器。')
    if(!Number.isFinite(x.start)||!Number.isFinite(x.end)||x.start<0||x.end<=x.start||x.end>m.duration+1e-6)
      block('range','起点须早于终点，且范围不能超出视频。')
    else if(!Number.isFinite(x.interval)||x.interval<0.1)block('interval','抽帧间隔至少为 0.1 秒。')
    else if(!x.frameCount)block('interval','单次最多 10000 张，请增大间隔或缩短范围。')
    else if(!local&&x.frameCount>30)block('interval','当前浏览器不支持选择本地输出目录，请调整间隔使抽帧数量不超过 30 张。')
    const w=x.width?Math.min(m.width,x.width):m.width
    const pixels=w*Math.ceil(m.height*w/m.width)
    if(!Number.isFinite(pixels)||pixels<=0||pixels>40_000_000)block('width','单张画面须在 4000 万像素以内，请降低分辨率。')
    const keys=x.strategy==='keyframes'
    count=keys?'待扫描关键帧':x.frameCount?x.frameCount+' 个采样点':'范围待调整'
    size='每帧 '+humanBytes(pixels*4)+'（未压缩）'
    if(keys)notes.push('实际张数取决于关键帧索引，最多 '+(local?'10000':'30')+' 张。')
    else if(x.strategy!=='interval'||x.deduplicate)notes.push('筛选或去重后张数可能减少。')
    if(x.resume&&(x.strategy!=='interval'||x.deduplicate))block('strategy','续作仅支持定时抽帧且需关闭去重。')
    if(!local)notes.push('仅支持手动下载，最多 30 张。')
  }
  if(x.nameError)block('naming',x.nameError)
  if(x.resume&&(!local||!x.locks))block('resume','续作需要目录写入和浏览器锁支持，请关闭续作或更换浏览器。')
  if(x.access==='denied')block('folder','目录读写权限已失效，请重新授权或更换目录。')
  const permission=x.folder?({unknown:'权限待确认',checking:'查询中',granted:'可读写',prompt:'开始时授权',denied:'未授权'})[x.access]:x.picker?'开始时选择目录':'无目录选择功能'
  if(x.resume)notes.push('续作额外读取完整源文件和历史输出以核验指纹。')
  return {issues,notes,count,size,decoder,permission}
}
