<script setup lang="ts">
import { direct, writable, canListen } from './downloads'
import { computed, ref, watch, shallowRef, onUnmounted } from 'vue'
import { media, container, run, folder, reset } from './session'
import { runContainerInWorker } from '../lib/container-client'
import { normalizeSubtitleText } from '../lib/subtitle-track.mjs'
import { extensionForTrack } from '../lib/track-format'
import { humanBytes, baseName } from '../lib/format'
import type { ToolId } from '../lib/tool-choice'
import type { ContainerOutput } from '../lib/container-ops'
const { mode } = defineProps<{ mode: ToolId }>()
const trackTitle = (id: string) =>
  id
    .replace('audio:', '音轨 ')
    .replace('video:', '视频轨 ')
    .replace(/^(mkv|mp4-handler):/, '字幕轨 ')
const extract = mode === 'audio' || mode === 'subtitle'
const format = ref<'mp4' | 'mkv'>(
    mode === 'mux' || (mode === 'remux' && !/\.mkv$/i.test(media.value?.name ?? '')) ? 'mkv' : 'mp4',
  ),
  selected = ref<string[]>([])
const confirmed = ref(false),
  sub = shallowRef<File>(),
  language = ref('zho'),
  results = ref<ContainerOutput[]>([])
const tracks = computed(
  () =>
    container.value?.tracks.filter((t) =>
      extract ? t.kind === mode : mode === 'mute' ? t.kind === 'video' : t.kind !== 'subtitle',
    ) ?? [],
)
const textFormat = ref<'vtt' | 'srt'>('vtt')
const picked = computed(() => tracks.value.filter((t) => selected.value.includes(t.id)))
const audioCount = computed(() => container.value?.tracks.filter((t) => t.kind === 'audio').length ?? 0)
const files = computed(() => {
  const stem = baseName(media.value?.name ?? '')
  if (!media.value || !picked.value.length) return []
  if (!extract) return [stem + '_packaged.' + format.value]
  return picked.value.map((t) => {
    const ext =
      mode === 'audio'
        ? extensionForTrack(t.codec, 'audio').ext
        : t.codec === 'S_TEXT/ASS'
          ? 'ass'
          : textFormat.value
    return stem + '_' + mode + '_' + t.id.split(':')[1] + '.' + ext
  })
})
const clip = ref(''),
  peaks = ref<number[]>([]),
  body = ref(''),
  count = ref(0),
  previewId = ref('')
function clearPreview() {
  if (clip.value) URL.revokeObjectURL(clip.value)
  clip.value = body.value = previewId.value = ''
  peaks.value = []
  count.value = 0
}
onUnmounted(clearPreview)
watch([selected, textFormat], clearPreview)
function preview(id: string) {
  const track = picked.value.find((t) => t.id === id)
  if (!track) return
  clearPreview()
  run(mode === 'audio' ? 'waveform' : 'extract-tracks', async (file, signal, ctx) => {
    const worker = new Worker(new URL('../workers/track-preview.worker.ts', import.meta.url), {
      type: 'module',
    })
    try {
      ctx.progress(0, mode === 'audio' ? '正在解码试听片段' : '正在读取字幕')
      await new Promise<void>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        worker.onerror = (e) => reject(Error(e.message || '预览失败'))
        worker.onmessage = ({ data }) => {
          if (signal.aborted) return
          if (data.error) {
            reject(Error(data.error))
            return
          }
          previewId.value = id
          if (data.blob) {
            clip.value = URL.createObjectURL(data.blob)
            peaks.value = data.peaks
          } else {
            body.value = data.body
            count.value = data.count
          }
          resolve()
        }
        worker.postMessage({ file, track: { ...track }, format: textFormat.value })
      })
      return '已读取 ' + trackTitle(id) + ' 预览'
    } finally {
      worker.terminate()
    }
  })
}
watch(
  container,
  () => {
    if (mode === 'remux') format.value = /\.mkv$/i.test(media.value?.name ?? '') ? 'mp4' : 'mkv'
    selected.value = tracks.value.filter((t) => t.selectable).map((t) => t.id)
    if (mode !== 'mux') sub.value = undefined
  },
  { immediate: true },
)
watch([selected, format, sub, language, textFormat], () => {
  confirmed.value = false
  results.value = []
  reset()
})
const omitted = computed(() => container.value?.tracks.filter((t) => !selected.value.includes(t.id)) ?? [])
const names = {
  audio: '提取音频',
  subtitle: '提取字幕',
  mute: '保存静音视频',
  mux: '封装字幕',
  remux: '转换封装',
}
function submit() {
  run(extract ? 'extract-tracks' : 'remux', async (file, signal, ctx) => {
    if (sub.value) {
      const text = new TextDecoder('utf-8', { fatal: true }).decode(await sub.value.arrayBuffer())
      normalizeSubtitleText(text, sub.value.name.split('.').pop() ?? '')
    }
    const target = await folder(signal, mode)
    results.value = []
    await runContainerInWorker(
      {
        file,
        folder: target,
        action: extract ? 'extract' : 'package',
        format: format.value,
        textFormat: textFormat.value,
        selectedIds: [...selected.value],
        acknowledgeUnlisted: confirmed.value,
        subtitles: sub.value ? [{ file: sub.value, language: language.value }] : undefined,
      },
      signal,
      {
        onProgress: ctx.progress,
        onOutput(o) {
          results.value.push(o)
          ctx.checkpoint(o.filename)
        },
      },
    )
    return '已校验 ' + results.value.length + ' 个输出文件'
  })
}
function attachFile(file: File) {
  if (mode === 'mux') sub.value = file
}
defineExpose({ attachFile })
function attach(e: Event) {
  const el = e.target as HTMLInputElement
  if (el.files?.[0]) attachFile(el.files[0])
  el.value = ''
}
</script>
<template>
  <div class="cols">
    <div class="panel">
      <h3>{{ extract ? '选择要提取的轨道' : mode === 'mute' ? '保留画面' : '选择保留的音视频轨' }}</h3>
      <p v-if="!tracks.length">
        {{ media ? '未发现对应轨道，请检查文件格式。' : '选择视频后显示可用轨道。' }}
      </p>
      <label v-for="t in tracks" :key="t.id" class="check track">
        <input type="checkbox" v-model="selected" :disabled="!t.selectable" :value="t.id" />
        <span
          >{{ trackTitle(t.id) }} · {{ t.codecLabel }} · {{ t.language }} {{ t.name
          }}<small>{{ t.detail }} {{ t.selectable ? '' : '· 暂不支持' }}</small></span
        ></label
      >
      <label v-if="mode === 'subtitle' && picked.some((t) => t.codec !== 'S_TEXT/ASS')"
        >字幕格式<select v-model="textFormat">
          <option value="vtt">WebVTT</option>
          <option value="srt">SRT</option>
        </select></label
      >
      <p v-if="mode === 'mute' && !audioCount && container" class="warning">
        未检测到音轨，当前文件无需静音。
      </p>
      <a v-if="mode === 'mute' && audioCount" href="#/audio">仅提取原音轨 →</a>
      <template v-if="mode === 'mux'"
        ><label
          >添加或拖入 UTF-8 字幕（最大 4 MB）<input
            type="file"
            class="pickerOnly"
            accept=".srt,.vtt"
            @change="attach"
        /></label>
        <strong>{{ sub?.name }}</strong>
        <p v-if="sub && (!sub.size || sub.size > 4000000)" class="warning">
          请选择非空且不超过 4 MB 的字幕。
        </p>
        <label
          >字幕语言<select v-model="language">
            <option value="zho">中文</option>
            <option value="eng">英语</option>
            <option value="jpn">日语</option>
            <option value="kor">韩语</option>
          </select></label
        ></template
      >
      <label v-else-if="!extract"
        >目标容器<select v-model="format">
          <option value="mp4">MP4</option>
          <option value="mkv">MKV</option>
        </select></label
      >
    </div>
    <div class="panel">
      <h3>输出预览</h3>
      <template v-if="files.length">
        <div class="stat" v-for="(name, i) in files" :key="name">
          <span>文件名</span><strong>{{ name }}</strong>
          <button v-if="extract" :disabled="mode === 'audio' && !canListen" @click="preview(picked[i].id)">
            {{ mode === 'audio' ? '试听' : '预览' }}
          </button>
        </div>
        <template v-if="clip">
          <div class="chart sound">
            <span v-for="(p, i) in peaks" :key="i" :style="{ height: Math.sqrt(p) * 100 + '%' }" />
          </div>
          <audio controls :src="clip" /><small
            >{{ trackTitle(previewId) }} · 前 12 秒单声道试听，导出保留原声道</small
          ></template
        >
        <template v-if="body"
          ><small>{{ trackTitle(previewId) }} · 共 {{ count }} 条 · 预览前 4,000 字符</small>
          <pre class="excerpt">{{ body }}</pre>
        </template>
        <template v-if="!extract">
          <div class="stat">
            保留视频<strong>{{
              picked
                .filter((t) => t.kind === 'video')
                .map((t) => t.codecLabel)
                .join('、') || '无'
            }}</strong>
          </div>
          <div class="stat">
            保留音轨<strong>{{ picked.filter((t) => t.kind === 'audio').length }} / {{ audioCount }}</strong>
          </div>
          <div class="stat" v-if="mode === 'mux'">
            新增字幕<strong>{{ sub?.name || '待选择' }} · {{ language }}</strong>
          </div>
        </template>
      </template>
      <p v-else>选择可用轨道后显示文件名和输出内容。</p>
      <p v-if="mode === 'audio'">每条音轨单独保存，容器由原始编码决定，不进行转码。</p>
      <p v-else-if="mode === 'subtitle'">
        支持 MP4 tx3g、MKV 文字字幕。可导出 VTT 或 SRT，不保留样式。ASS 轨保留原格式。
      </p>
      <p v-else-if="mode === 'mux'">外部字幕将作为可关闭的 WebVTT 软字幕写入 MKV，不烧录到画面。</p>
      <p v-else>复制 {{ selected.length }} 条轨道至 {{ format.toUpperCase() }}，不兼容的编码会停止导出。</p>
      <p v-for="w in extract ? [] : container?.warnings" :key="w" class="warning">{{ w }}</p>
      <p v-if="omitted.length && !extract">
        输出不包含　{{ omitted.map((t) => trackTitle(t.id) + ' ' + t.codecLabel).join('、') }}
      </p>
      <label class="check" v-if="container"
        ><input
          type="checkbox"
          v-model="confirmed"
        />确认仅输出所选轨道，忽略其他轨道、附件和未识别内容。源文件保持不变。</label
      >
      <button
        class="primary wide"
        :disabled="
          !writable ||
          (mode === 'mute' && !audioCount) ||
          !confirmed ||
          !selected.length ||
          (mode === 'mux' && (!sub || !sub.size || sub.size > 4000000))
        "
        @click="submit"
      >
        {{ names[mode as keyof typeof names] }}{{ direct ? ' · 选择目录' : '' }}
      </button>
      <div v-for="r in results" :key="r.filename" class="entry">
        {{ r.filename }}<small>已验证 · {{ humanBytes(r.bytes) }}</small>
      </div>
    </div>
  </div>
</template>
