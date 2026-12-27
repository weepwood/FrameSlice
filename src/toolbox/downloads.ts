import { shallowRef } from 'vue'
import { supportsFolderWrite, downloadBlob } from '../lib/storage'
import { friendlyError } from '../lib/format'

export const direct = supportsFolderWrite()
export const staged =
  !direct &&
  !!navigator.storage?.getDirectory &&
  typeof FileSystemFileHandle !== 'undefined' &&
  'createWritable' in FileSystemFileHandle.prototype
export const writable = direct || staged
export const canCapture = typeof VideoDecoder !== 'undefined' && typeof OffscreenCanvas !== 'undefined'
export const canListen = typeof AudioDecoder !== 'undefined'

type Batch = { id: string; names: string[] }
export const batches = shallowRef<Batch[]>([])
const namespace = 'frameslice-toolbox-exports-v1'
const manifest = '.completed.json'
async function root() {
  return (await navigator.storage.getDirectory()).getDirectoryHandle(namespace, { create: true })
}
// Only completed jobs are discoverable. Never expose files that failed verification.
export async function refreshBatches() {
  if (!staged) return
  const result: Batch[] = []
  const storage = await root()
  for await (const [id, entry] of (
    storage as FileSystemDirectoryHandle & { entries(): AsyncIterable<[string, FileSystemHandle]> }
  ).entries()) {
    if (entry.kind !== 'directory' || !/^\d{13}-[a-f0-9-]{36}$/.test(id)) continue
    try {
      const meta = await (await (entry as FileSystemDirectoryHandle).getFileHandle(manifest)).getFile()
      if (meta.size > 4000000) continue
      const names = JSON.parse(await meta.text())
      if (Array.isArray(names) && names.every((n) => typeof n === 'string' && n !== manifest))
        result.push({ id, names })
    } catch {
      /* Concurrent write or cleanup. */
    }
  }
  batches.value = result.sort((a, b) => b.id.localeCompare(a.id))
}
export async function prepare() {
  const storage = await root()
  const id = Date.now() + '-' + crypto.randomUUID()
  const dir = await storage.getDirectoryHandle(id, { create: true })
  return { id, dir, names: new Set<string>() }
}
export async function finish(batch: Awaited<ReturnType<typeof prepare>>) {
  const { dir, names, id } = batch
  if (!names.size) {
    await (await root()).removeEntry(id)
    return
  }
  const stream = await (await dir.getFileHandle(manifest, { create: true })).createWritable()
  try {
    await stream.write(JSON.stringify([...names]))
    await stream.close()
  } catch (e) {
    await stream.abort().catch(() => {})
    throw e
  }
  batches.value = [{ id, names: [...names] }, ...batches.value.filter((b) => b.id !== id)]
}
export async function download(batch: Batch, name: string) {
  try {
    const dir = await (await root()).getDirectoryHandle(batch.id)
    downloadBlob(await (await dir.getFileHandle(name)).getFile(), name)
  } catch (e) {
    window.alert('无法下载，请刷新任务中心。' + friendlyError(e))
  }
}
export async function discard(batch: Batch) {
  if (!window.confirm('确认清除此组浏览器临时输出？请先完成下载。已下载到电脑的文件不受影响。')) return
  try {
    const storage = await root(),
      dir = await storage.getDirectoryHandle(batch.id)
    for (const name of [...batch.names, manifest])
      await dir.removeEntry(name).catch((e) => {
        if (e.name !== 'NotFoundError') throw e
      })
    await storage.removeEntry(batch.id)
    batches.value = batches.value.filter((b) => b.id !== batch.id)
  } catch (e) {
    window.alert('无法清除，请在下载完成后重试。' + friendlyError(e))
  }
}
