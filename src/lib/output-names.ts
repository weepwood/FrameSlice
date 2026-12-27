import { baseName, checkCanceled, fileTime } from './format'

export const splitPattern = '{name}_part_{001}'
export const framePattern = '{name}_{time}'
export function frameExtension(format:string) {
  return format === 'image/png' ? 'png' : format === 'image/webp' ? 'webp' : 'jpg'
}
const key = (name:string) => name.normalize('NFKC').toUpperCase()
const encoder = new TextEncoder()

export function makeNamer(source:string, pattern:string, extension:string) {
  const stem = baseName(source)
  const token = /\{(name|time|0{0,7}1)\}/g
  if (!pattern.trim() || pattern.length > 128 || /[{}]/.test(pattern.replace(token,'')))
    throw Error('请填写有效模板，可使用 {name}、{001} 和 {time}。')
  return (seconds:number,index:number) => {
    const body = pattern.replace(token, (_,field:string) => field === 'name' ? stem :
      field === 'time' ? fileTime(seconds) : String(index+1).padStart(field.length,'0'))
    const normalized = body.normalize('NFKC')
    if (!normalized.trim() || /[<>:"/\\|?*\x00-\x1f\x7f]|[. ]$/.test(normalized) ||
        /^(con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i.test(normalized))
      throw Error('文件名含非法字符、保留名称或末尾空格、句点。')
    const name = body+'.'+extension
    if (encoder.encode(name).length > 255) throw Error('文件名超过 255 字节，请缩短模板。')
    return name
  }
}

export function uniqueNames(names:string[]) {
  const keys = new Set<string>()
  for (const name of names) {
    if (keys.has(key(name))) throw Error('文件名重复，请加入 {001} 序号：'+name)
    keys.add(key(name))
  }
  return names
}

export function sampleNames(names:string[]) {
  return names.length <= 6 ? names : [...names.slice(0,3),'…',...names.slice(-3)]
}

// Only exact matches are eligible for the journal's full fingerprint check.
export async function inspectDirectory(folder:FileSystemDirectoryHandle, names:string[], resume:boolean, signal:AbortSignal) {
  const expected = new Map(names.map(n=>[key(n),n]))
  const occupied = new Set<string>()
  const entries = folder as FileSystemDirectoryHandle & { values():AsyncIterable<FileSystemHandle> }
  for await (const entry of entries.values()) {
    checkCanceled(signal)
    occupied.add(key(entry.name))
    const name = expected.get(key(entry.name))
    if (name && !(resume && entry.kind==='file' && entry.name===name))
      throw Error('输出目录存在同名文件或目录，已停止：'+entry.name)
  }
  // Sharpest-frame timestamps are decided by decoding, after the scan.
  return (name:string) => {
    if(occupied.has(key(name))) throw Error('输出目录存在同名文件或目录，已停止：'+name)
  }
}

// Probe before notifying the client's incomplete-file cleanup handler.
export async function requireVacant(folder:FileSystemDirectoryHandle,name:string,signal:AbortSignal) {
  checkCanceled(signal)
  try {
    await folder.getFileHandle(name)
  } catch (e) {
    checkCanceled(signal)
    if (e instanceof DOMException && e.name==='NotFoundError') return
    if (!(e instanceof DOMException && e.name==='TypeMismatchError')) throw e
  }
  throw Error('输出已存在，已停止写入：'+name)
}
