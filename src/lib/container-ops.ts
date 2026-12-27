import {
  Conversion, EncodedPacketSink, MkvOutputFormat, Mp4OutputFormat,
  FlacOutputFormat, Mp3OutputFormat, OggOutputFormat,
  Output, StreamTarget, TextSubtitleSource,
} from 'mediabunny'
import type { InputTrack, InputVideoTrack, InputAudioTrack, OutputFormat } from 'mediabunny'
import {extractMp4Text,listMp4TextTracks} from './mp4-text-extract'
import {extractMkvText} from './mkv-text-extract'
import {saveBlob} from './storage'
import {splitVideo} from './split'
import {inspectMp4Handlers} from './mp4-track-guard'
import {mergeVideoOnly} from './merge'
import { openInput } from './media'
import { baseName, checkCanceled } from './format'
import { probeMatroska } from './mkv-probe.mjs'
import type { MkvProbe } from './mkv-probe.mjs'
import { normalizeSubtitleText } from './subtitle-track.mjs'
import { assertDuration, timelineTolerance } from './timeline-validation.mjs'

export type ContainerKind = 'video' | 'audio' | 'subtitle'
export interface ContainerTrack {
  id: string
  kind: ContainerKind
  codec: string
  codecLabel: string
  language: string
  name: string
  detail: string
  selectable: boolean
}
export interface ContainerInspection {
  name: string
  size: number
  duration: number
  tracks: ContainerTrack[]
  mkv: MkvProbe | null
  warnings: string[]
}
export type ContainerFormat = 'mkv' | 'mp4' | 'flac' | 'mp3' | 'ogg'
export type ContainerAction = 'extract' | 'package' | 'trim' | 'merge'
export interface ContainerOutput {
  filename: string
  bytes: number
  trackIds: string[]
  verified: true
  subtitleTrackAdded: boolean
  subtitleTrackCount?:number
  excludedAacPreroll?:{packets:number;bytes:number}
}
export interface ContainerOptions {
  file: File
  folder: FileSystemDirectoryHandle
  action: ContainerAction
  format: ContainerFormat
  selectedIds: string[]
  subtitle?: File | null
  subtitles?:{file:File;language:string}[]
  range?:{start:number;end:number}
  mergeFiles?:File[]
  allowAacPreroll?:boolean
  language?: string
  acknowledgeUnlisted: boolean
  signal: AbortSignal
  onProgress: (fraction: number, label: string) => void
  onFileStart: (name: string) => void
  onOutput: (result: ContainerOutput) => void
}

function trackId(track: InputTrack): string {
  return `${track.type}:${track.id}`
}

function prettyCodec(codec: string): string {
  return ({ avc: 'H.264', hevc: 'H.265', aac: 'AAC', mp3: 'MP3', opus: 'Opus',
    vorbis: 'Vorbis', flac: 'FLAC', av1: 'AV1', vp9: 'VP9', vp8: 'VP8',
    ac3: 'AC-3', eac3: 'E-AC-3', dts: 'DTS', truehd: 'TrueHD' } as Record<string, string>)[codec] || codec.toUpperCase()
}

/** Embedded text can only be extracted from its own container; WebM and M4A entries are listed but not selectable. */
const TEXT_EXTRACTION_CONTAINERS = { mkv: /\.mkv$/i, 'mp4-handler': /\.(mp4|mov|m4v)$/i } as const
function canExtractText(kind: keyof typeof TEXT_EXTRACTION_CONTAINERS, fileName: string): boolean {
  return TEXT_EXTRACTION_CONTAINERS[kind].test(fileName)
}

export async function inspectContainer(file: File): Promise<ContainerInspection> {
  const input = openInput(file)
  try {
    const [tracks, duration] = await Promise.all([input.getTracks(), input.computeDuration()])
    if (!tracks.length) throw Error('文件未包含可识别的视频或音频轨道。')
    const result: ContainerTrack[] = []
    for (const track of tracks) {
      if (track.type !== 'video' && track.type !== 'audio') continue
      const [codec, language, name] = await Promise.all([
        track.getCodec(), track.getLanguageCode(), track.getName(),
      ])
      const dimension = track.isVideoTrack()
        ? `${await track.getDisplayWidth()} × ${await track.getDisplayHeight()}`
        : track.isAudioTrack()
          ? `${await track.getNumberOfChannels()} 声道 · ${await track.getSampleRate()} Hz`
          : ''
      result.push({
        id: trackId(track), kind: track.type, codec: codec || '',
        codecLabel: codec ? prettyCodec(codec) : '未知编码',
        language: language || 'und', name: name || '',
        detail: dimension, selectable: Boolean(codec),
      })
    }
    const mkv = /\.(mkv|webm)$/i.test(file.name) ? await probeMatroska(file) : null
    const warnings: string[] = []
    if (mkv) {
      if (!mkv.foundTracks) warnings.push('未能完整读取 MKV 轨道表；其他字幕、附件或轨道可能存在。')
      else {
        const unsupported = mkv.tracks.filter(t => t.kind === 'subtitle' || t.kind === 'other')
        for (const t of unsupported) {
          result.push({
            id: `mkv:${t.number}`, kind: 'subtitle', codec: t.codecId,
            codecLabel: t.codecId || '未知轨道',
            language: t.language, name: t.name,
            detail: t.kind==='subtitle'&&t.codecId==='S_TEXT/ASS'?'ASS 文本及样式：可提取 ASS，不含附件字体':['S_TEXT/UTF8','S_TEXT/WEBVTT'].includes(t.codecId)&&t.kind==='subtitle'?'内嵌 UTF-8 文本：可独立提取 VTT，暂不复制封装':'其他字幕或轨道：当前不支持',
            selectable: canExtractText('mkv', file.name) && t.kind==='subtitle'&&['S_TEXT/UTF8','S_TEXT/WEBVTT','S_TEXT/ASS'].includes(t.codecId),
          })
        }
        if (unsupported.length) warnings.push('检测到当前无法复制的内嵌字幕或其他轨道；处理前必须确认不保留。')
      }
      if (mkv.attachments) warnings.push('检测到 MKV 附件；此版本重封装不会保留附件。')
      if (mkv.chapters) warnings.push('检测到章节；此版本重封装不会保留章节。')
    }
    if (/\.(mp4|mov|m4v|m4a)$/i.test(file.name)) {
    try{const handlers=await inspectMp4Handlers(file),textTracks=await listMp4TextTracks(file);for(const [i,handler] of handlers.entries())if(handler!=='vide'&&handler!=='soun')result.push({id:'mp4-handler:'+i,kind:'subtitle',codec:handler,codecLabel:handler,language:'und',name:'',detail:textTracks.includes(i)?'tx3g 文本：可提取 VTT（不保留样式）':'内嵌字幕或其他轨道：尚不能复制',selectable:canExtractText('mp4-handler',file.name)&&textTracks.includes(i)});if(handlers.some(h=>h!=='vide'&&h!=='soun'))warnings.push('MP4 包含尚不支持的内嵌字幕或其他轨道，重封装不会保留。')}
    catch{warnings.push('无法独立验证 MP4 轨道表，请谨慎处理。')}
  }
    if (!Number.isFinite(duration) || duration <= 0) warnings.push('媒体时长无法确认，请谨慎操作。')
    return { name: file.name, size: file.size, duration, tracks: result, mkv, warnings }
  } finally {
    input.dispose()
  }
}

function outputFormat(format: ContainerFormat): OutputFormat {
  switch (format) {
    case 'mkv': return new MkvOutputFormat()
    case 'mp4': return new Mp4OutputFormat()
    case 'flac': return new FlacOutputFormat()
    case 'mp3': return new Mp3OutputFormat()
    case 'ogg': return new OggOutputFormat()
  }
}

function extensionForTrack(codec: string, kind: ContainerKind): { ext: string; format: ContainerFormat } {
  if (kind === 'video') return { ext: 'mkv', format: 'mkv' }
  if (codec === 'aac') return { ext: 'm4a', format: 'mp4' }
  if (codec === 'flac') return { ext: 'flac', format: 'flac' }
  if (codec === 'mp3') return { ext: 'mp3', format: 'mp3' }
  if (codec === 'opus' || codec === 'vorbis') return { ext: 'ogg', format: 'ogg' }
  return { ext: 'mkv', format: 'mkv' }
}

async function verifyOutput(file: File, expected: InputTrack[], sourceDuration: number, subtitleCount: number): Promise<void> {
  if (file.size <= 64) throw Error('输出过小，封装可能未完成。')
  const outputInput = openInput(file)
  try {
    const [tracks, duration] = await Promise.all([outputInput.getTracks(), outputInput.computeDuration()])
    const kinds = expected.map(t => t.type).sort().join(',')
    if (tracks.map(t => t.type).sort().join(',') !== kinds) {
      throw Error('输出的音视频轨道数量或类型与选择不一致。')
    }
    const codecs = (await Promise.all(tracks.map(t => t.getCodec()))).map(String).sort().join(',')
    const expectedCodecs = (await Promise.all(expected.map(t => t.getCodec()))).map(String).sort().join(',')
    if (codecs !== expectedCodecs) throw Error('输出轨道编码与源文件不一致，校验失败。')
    if (!Number.isFinite(duration) || duration <= 0 ||
        (Number.isFinite(sourceDuration) && duration > sourceDuration + 3)) {
      throw Error('输出文件时长不合理。')
    }
    // Match each output track against an unused selected source track by kind, codec and presentation span.
    const unmatched = await Promise.all(expected.map(async track => {
      const sink = new EncodedPacketSink(track)
      const [first, last, codec] = await Promise.all([sink.getFirstPacket(), sink.getPacket(Infinity), track.getCodec()])
      if (!first || !last) throw Error('源轨道缺少首尾压缩包。')
      return { kind: track.type, codec, span: last.timestamp + last.duration - first.timestamp, tolerance: timelineTolerance(first.duration, last.duration) }
    }))
    for (const track of tracks) {
      const sink = new EncodedPacketSink(track)
      const [first, last] = await Promise.all([sink.getFirstPacket(), sink.getPacket(Infinity)])
      if (!first || !last || first.byteLength <= 0 || last.byteLength <= 0) {
        throw Error('输出的音视频轨道缺少首尾压缩包。')
      }
      const codec = await track.getCodec()
      const span = last.timestamp + last.duration - first.timestamp
      const match = unmatched.findIndex(item => item.kind === track.type && item.codec === codec && Math.abs(item.span - span) <= item.tolerance + 1e-6)
      if (match < 0) throw Error('封装校验失败：输出轨道时长偏离所选源轨道。')
      const [item] = unmatched.splice(match, 1)
      assertDuration(span, item.span, item.tolerance)
    }
  } finally {
    outputInput.dispose()
  }
  if (subtitleCount) {
    const mkv = await probeMatroska(file)
    if (!mkv.foundTracks || mkv.tracks.filter(t => t.kind === 'subtitle' && t.codecId.includes('WEBVTT')).length!==subtitleCount) {
      throw Error('封装后无法检测到 WebVTT 字幕轨道，已取消输出。')
    }
  }
}

async function exportOne(
  options: ContainerOptions,
  selected: InputTrack[],
  filename: string,
  format: ContainerFormat,
  subtitles: { webvtt: string; count: number; language:string; name:string }[],
): Promise<ContainerOutput> {
  const { file, folder, signal, onProgress, onFileStart } = options
  checkCanceled(signal)
  // Each task has its own directory. Failures remove only the incomplete output.
  onFileStart(filename)
  const handle = await folder.getFileHandle(filename, { create: true })
  let writable: FileSystemWritableFileStream
  try { writable = await handle.createWritable() }
  catch (error) {
    await folder.removeEntry(filename).catch(() => {})
    throw error
  }
  const input = openInput(file)
  const output = new Output({
    format: outputFormat(format),
    target: new StreamTarget(writable, { chunked: true, chunkSize: 1024 * 1024 }),
  })
  let conversion: Conversion | null = null
  let finalized = false
  const selectedSet = new Set(selected.map(trackId))
  try {
    conversion = await Conversion.init({
      input, output, copy: { mode: 'forced' }, composable: subtitles.length>0,
      video: (track: InputVideoTrack) => ({ discard: !selectedSet.has(trackId(track)) }),
      audio: (track: InputAudioTrack) => ({ discard: !selectedSet.has(trackId(track)) }),
    })
    const actual = new Set(conversion.utilizedTracks.map(trackId))
    if (!conversion.isValid || actual.size !== selectedSet.size ||
      [...selectedSet].some(id => !actual.has(id))) {
      const failed = conversion.discardedTracks
        .filter(t => selectedSet.has(trackId(t.track)))
        .map(t => `${trackId(t.track)}：${t.reason}`)
      throw Error('选定轨道无法在该容器中直接无损复制：' + (failed.join('；') || '请改用 MKV 或取消不兼容轨道。'))
    }
    checkCanceled(signal)
    const onAbort = () => { void conversion?.cancel().catch(() => {}) }
    signal.addEventListener('abort', onAbort, { once: true })
    try {
      conversion.onProgress = value => onProgress(value * .95, '正在无损复制压缩轨道…')
      if (subtitles.length) {
        const sources=subtitles.map(subtitle=>{const source=new TextSubtitleSource('webvtt');output.addSubtitleTrack(source,{languageCode:subtitle.language,name:subtitle.name});return {source,subtitle}})
        await output.start()
        await Promise.all([
          conversion.execute(),
          ...sources.map(({source,subtitle})=>source.add(subtitle.webvtt).then(()=>source.close())),
        ])
        await output.finalize()
      } else {
        await conversion.execute()
      }
      finalized = true
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
    checkCanceled(signal)
    const finished = await handle.getFile()
    onProgress(.96, '正在检查导出文件的轨道与时长…')
    await verifyOutput(finished, selected, await input.computeDuration(), subtitles.length)
    checkCanceled(signal)
    return {
      filename, bytes: finished.size, trackIds: selected.map(trackId),
      verified: true, subtitleTrackAdded: subtitles.length>0,subtitleTrackCount:subtitles.length,
    }
  } catch (error) {
    if (!finalized) await output.cancel().catch(() => {})
    else await writable.abort().catch(() => {})
    await folder.removeEntry(filename).catch(() => {})
    throw error
  } finally {
    input.dispose()
  }
}

/**
 * Browser-local file-backed extraction/remux. All outputs use compressed packet
 * copying; incompatible codecs are rejected, NEVER silently transcoded/dropped.
 */
export async function executeContainerTask(options: ContainerOptions): Promise<ContainerOutput[]> {
  const { file, selectedIds, action, format, signal, onProgress, onOutput } = options
  if (!options.folder) throw Error('必须选择本地输出目录。')
  if(action==='merge'){const result=await mergeVideoOnly(options.mergeFiles??[],options.folder,signal,onProgress,options.onFileStart,options.allowAacPreroll===true);const out:ContainerOutput={...result,trackIds:result.trackIds,verified:true,subtitleTrackAdded:false};onOutput(out);return [out]}
  if(action==='trim'){if(!options.range)throw Error('缺少截取区间');const results=await splitVideo({file,folder:options.folder,maxBytes:Number.MAX_SAFE_INTEGER,range:options.range,verificationLevel:'deep',signal,onProgress,onFileStart:options.onFileStart,onSegment:()=>{}});return results.map(part=>{const out:ContainerOutput={filename:part.filename,bytes:part.size,trackIds:['原音视频轨'],verified:true,subtitleTrackAdded:false};onOutput(out);return out})}
  if (!Array.isArray(selectedIds) || selectedIds.length === 0 || selectedIds.length > 64 ||
      new Set(selectedIds).size !== selectedIds.length) throw Error('请选择有效的媒体轨道。')
  if (!['extract', 'package'].includes(action) || !['mkv', 'mp4'].includes(format)) throw Error('不支持的处理任务。')
  if (/\.(mkv|webm)$/i.test(file.name) && !options.acknowledgeUnlisted) {
    throw Error('MKV 可能包含尚不能保留的字幕、字体或章节，请先确认轨道丢弃提示。')
  }
  const entries=options.subtitles??(options.subtitle?[{file:options.subtitle,language:options.language||'zho'}]:[])
  if(entries.length>8||entries.reduce((n,s)=>n+s.file.size,0)>16_000_000)throw Error('最多 8 条字幕，总大小不超过 16MB')
  if(entries.length&&(action!=='package'||format!=='mkv'))throw Error('多字幕软封装仅支持 MKV')
  const subtitles=await Promise.all(entries.map(async ({file,language})=>{
    if(file.size>4_000_000||!/^([a-z]{3})$/.test(language))throw Error('字幕大小或 ISO 639 语言代码无效')
    return {...normalizeSubtitleText(await file.text(),file.name.split('.').pop()||''),language,name:baseName(file.name)}
  }))
  const input = openInput(file)
  try {
  const available: InputTrack[] = await input.getTracks()
  if(/\.(mp4|mov|m4v|m4a)$/i.test(file.name)&&!options.acknowledgeUnlisted){const handlers=await inspectMp4Handlers(file);if(handlers.length!==available.length||handlers.some(h=>h!=='vide'&&h!=='soun'))throw Error('MP4 存在未支持轨道，必须明确确认不保留。')}
  const textIds=selectedIds.filter(id=>/^(mkv|mp4-handler):\d+$/.test(id))
  if(textIds.length&&(action!=='extract'||textIds.some(id=>id.startsWith('mkv:')?!/\.mkv$/i.test(file.name):!/\.(mp4|mov|m4v)$/i.test(file.name))))throw Error('内嵌文本字幕仅支持对应容器的独立提取')
  const selected = available.filter(t => selectedIds.includes(trackId(t)))
  if (selected.length+textIds.length !== selectedIds.length ||
    selected.some(t => t.type !== 'video' && t.type !== 'audio')) {
    throw Error('选中的轨道不存在或无法提取，请重新扫描文件。')
  }
  const base = baseName(file.name)
  const plan = action === 'extract'
    ? await Promise.all(selected.map(async track => {
      const codec = await track.getCodec()
      const output = extensionForTrack(codec || '', track.type as ContainerKind)
      return { selected: [track], filename: `${base}_${track.type}_${track.id}.${output.ext}`, format: output.format, subtitles: [] }
    }))
    : [{ selected, filename: `${base}_packaged.${format}`, format, subtitles }]
  const results: ContainerOutput[] = []
  for(const id of textIds){checkCanceled(signal);const track=Number(id.split(':')[1]),isMkv=id.startsWith('mkv:'),ass=isMkv&&(await probeMatroska(file)).tracks.find(t=>t.number===track)?.codecId==='S_TEXT/ASS',text=isMkv?await extractMkvText(file,track,signal,ass?'ass':'vtt'):await extractMp4Text(file,track,signal),filename=base+'_subtitle_'+track+(ass?'.ass':'.vtt'),blob=new Blob([text.webvtt],{type:ass?'text/plain':'text/vtt'});options.onFileStart(filename);try{await saveBlob(options.folder,filename,blob,signal);const saved=await (await options.folder.getFileHandle(filename)).getFile();if(await saved.text()!==text.webvtt)throw Error('字幕回读校验失败');checkCanceled(signal)}catch(e){await options.folder.removeEntry(filename).catch(()=>{});throw e}const result:ContainerOutput={filename,bytes:blob.size,trackIds:[id],verified:true,subtitleTrackAdded:false};results.push(result);onOutput(result)}
  for (let i = 0; i < plan.length; i++) {
    checkCanceled(signal)
    const item = plan[i]
    const result = await exportOne(options, item.selected, item.filename, item.format, item.subtitles)
    results.push(result)
    onOutput(result)
    onProgress((i + 1) / plan.length, `已完成 ${i + 1} / ${plan.length} 个输出`)
  }
  return results
  } finally {
    input.dispose()
  }
}
