import { staged, prepare, finish } from './downloads'
import { ref, shallowRef, watch } from 'vue'
import { workspace, type JobContext, type JobType } from '../core/workspace'
import { inspectWithWorker } from '../lib/worker-client'
import { scanContainerInWorker } from '../lib/container-client'
import { chooseFolder, supportsFolderWrite } from '../lib/storage'
import { friendlyError } from '../lib/format'
import type { Cue } from '../../apps/caption-studio/src/lib/captions'

export const media = shallowRef<File>()
export const video = shallowRef<Awaited<ReturnType<typeof inspectWithWorker>>>()
export const container = shallowRef<Awaited<ReturnType<typeof scanContainerInWorker>>>()
export const transcriptSource = shallowRef<File>()
watch(media, () => {
  transcriptSource.value = undefined
})
export const cues = ref<Cue[]>([]),
  captionName = ref(''),
  dirty = ref(false)
export const busy = ref(false),
  error = ref(''),
  message = ref(''),
  progress = ref(0),
  directory = ref('')
export const sourceUrl = ref('')
watch(media, (file, _, cleanup) => {
  sourceUrl.value = file ? URL.createObjectURL(file) : ''
  const url = sourceUrl.value
  cleanup(() => {
    if (url) URL.revokeObjectURL(url)
  })
})
export function clearMedia() {
  if (busy.value) return
  reset()
  media.value = video.value = container.value = undefined
  scanError.value = ''
}
export const scanError = ref('')
let batch: Awaited<ReturnType<typeof prepare>> | undefined
let active: AbortController | undefined
export function cancel() {
  active?.abort()
}
export function reset() {
  error.value = message.value = directory.value = ''
  progress.value = 0
}
export async function folder(signal: AbortSignal, tool: string, selected?: FileSystemDirectoryHandle) {
  if (staged) {
    signal.throwIfAborted()
    batch = await prepare()
    directory.value = '浏览器临时空间 · 在任务中心下载与清理'
    return batch.dir
  }
  if (!supportsFolderWrite())
    throw Error('保存到目录需要桌面 Chrome 或 Edge，请通过 HTTPS 或 localhost 打开。')
  const parent = selected ?? (await chooseFolder())
  signal.throwIfAborted()
  const name = 'FrameSlice-' + tool + '-' + crypto.randomUUID()
  const target = await parent.getDirectoryHandle(name, { create: true })
  directory.value = parent.name + '/' + name
  return target
}
type Work = (file: File, signal: AbortSignal, ctx: JobContext) => Promise<string>
export async function run(type: JobType, work: Work, file = media.value) {
  if (!file || busy.value) return
  reset()
  busy.value = true
  message.value = '准备中…'
  const { signal } = (active = new AbortController())
  try {
    message.value = await workspace.run(type, file, signal, async (ctx) => {
      const result = await work(file, signal, {
        ...ctx,
        checkpoint(name) {
          batch?.names.add(name)
          ctx.checkpoint(name)
        },
        progress(p, l) {
          progress.value = p
          if (l) message.value = l
          ctx.progress(p, l)
        },
      })
      signal.throwIfAborted()
      return result
    })
    progress.value = 1
  } catch (e) {
    message.value = ''
    if (signal.aborted || (e instanceof Error && e.name === 'AbortError'))
      message.value = directory.value ? '已取消，已完成的文件保留在输出目录。' : '已取消'
    else error.value = friendlyError(e)
  } finally {
    if (batch) {
      try {
        await finish(batch)
      } catch (e) {
        error.value = (error.value + ' 浏览器输出登记失败：' + friendlyError(e)).trim()
      } finally {
        batch = undefined
      }
    }
    busy.value = false
    active = undefined
  }
}
export async function open(file: File) {
  if (busy.value) return
  video.value = container.value = undefined
  media.value = file
  scanError.value = ''
  await run('inspect', async (_, signal) => {
    try {
      video.value = await inspectWithWorker(file, signal)
    } catch (e) {
      signal.throwIfAborted()
      scanError.value = friendlyError(e)
    }
    return ''
  })
  if (message.value) return
  await run('container-scan', async (_, signal) => {
    container.value = await scanContainerInWorker(file, signal)
    return ''
  })
  if (video.value && error.value) {
    scanError.value = error.value
    error.value = ''
  }
}
