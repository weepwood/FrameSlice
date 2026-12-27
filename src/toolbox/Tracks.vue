<script setup lang="ts">
import { computed, ref, watch, shallowRef } from 'vue'
import { media, container, run, folder, reset } from './session'
import { runContainerInWorker } from '../lib/container-client'
import { humanBytes } from '../lib/format'
import type { ToolId } from '../lib/tool-choice'
import type { ContainerOutput } from '../lib/container-ops'
const { mode } = defineProps<{ mode: ToolId }>()
const extract = mode === 'audio' || mode === 'subtitle'
const format = ref<'mp4' | 'mkv'>(mode === 'mux' ? 'mkv' : 'mp4'),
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
watch(
  container,
  () => {
    selected.value = tracks.value.filter((t) => t.selectable).map((t) => t.id)
    sub.value = undefined
  },
  { immediate: true },
)
watch([selected, format, sub, language], () => {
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
  results.value = []
  run(extract ? 'extract-tracks' : 'remux', async (file, signal, ctx) => {
    const target = await folder(signal, mode)
    await runContainerInWorker(
      {
        file,
        folder: target,
        action: extract ? 'extract' : 'package',
        format: format.value,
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
function attach(e: Event) {
  const el = e.target as HTMLInputElement
  sub.value = el.files?.[0]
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
      <label v-for="t in tracks" :key="t.id" class="check entry">
        <input type="checkbox" v-model="selected" :disabled="!t.selectable" :value="t.id" />
        <span
          >{{ t.id }} · {{ t.codecLabel }} · {{ t.language }} {{ t.name
          }}<small>{{ t.detail }} {{ t.selectable ? '' : '· 暂不支持' }}</small></span
        ></label
      >
      <template v-if="mode === 'mux'"
        ><label>添加 UTF-8 字幕（最大 4 MB）<input type="file" accept=".srt,.vtt" @change="attach" /></label>
        <strong>{{ sub?.name }}</strong>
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
      <h3>输出检查</h3>
      <p v-if="mode === 'audio'">每条音轨单独保存，容器由原始编码决定，不进行转码。</p>
      <p v-else-if="mode === 'subtitle'">
        支持 MP4 tx3g、MKV 文字字幕。导出为 VTT 或 ASS，转换为 VTT 时不保留样式。
      </p>
      <p v-else-if="mode === 'mux'">外部字幕将作为可关闭的 WebVTT 软字幕写入 MKV，不烧录到画面。</p>
      <p v-else>复制 {{ selected.length }} 条轨道至 {{ format.toUpperCase() }}，不兼容的编码会停止导出。</p>
      <p v-for="w in container?.warnings" :key="w" class="warning">{{ w }}</p>
      <p v-if="omitted.length">输出不包含　{{ omitted.map((t) => t.id + ' ' + t.codecLabel).join('、') }}</p>
      <label class="check" v-if="container"
        ><input
          type="checkbox"
          v-model="confirmed"
        />确认仅输出所选轨道，忽略其他轨道、附件和未识别内容。源文件保持不变。</label
      >
      <button
        class="primary"
        :disabled="!confirmed || !selected.length || (mode === 'mux' && (!sub || sub.size > 4194304))"
        @click="submit"
      >
        {{ names[mode as keyof typeof names] }} · 选择目录
      </button>
      <div v-for="r in results" :key="r.filename" class="entry">
        {{ r.filename }}<small>已验证 · {{ humanBytes(r.bytes) }}</small>
      </div>
    </div>
  </div>
</template>
