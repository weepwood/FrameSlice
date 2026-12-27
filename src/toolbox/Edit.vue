<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { media, sourceUrl, video, run, folder, reset } from './session'
import { analyzeWithWorker } from '../lib/worker-client'
import { runContainerInWorker } from '../lib/container-client'
import { humanBytes } from '../lib/format'
const { mode } = defineProps<{ mode: 'merge' | 'trim' }>()
const files = shallowRef<File[]>([]),
  keys = shallowRef<number[]>([]),
  start = ref(0),
  end = ref(0),
  allow = ref(false),
  result = ref('')
watch(
  media,
  (f) => {
    files.value = f ? [f] : []
    keys.value = []
  },
  { immediate: true },
)
watch([files, start, end], () => {
  allow.value = false
  result.value = ''
  reset()
})
function add(e: Event) {
  const el = e.target as HTMLInputElement
  files.value = [...files.value, ...Array.from(el.files ?? [])]
  el.value = ''
}
function move(i: number, step: number) {
  const next = [...files.value],
    [item] = next.splice(i, 1)
  if (step) next.splice(i + step, 0, item)
  files.value = next
}
const player = ref<HTMLVideoElement>()
watch(start, (t) => {
  if (player.value) player.value.currentTime = t
})
function preview() {
  const v = player.value
  if (!v) return
  v.currentTime = start.value
  v.ontimeupdate = () => {
    if (v.currentTime >= end.value) {
      v.pause()
      v.ontimeupdate = null
    }
  }
  void v.play().catch(() => {
    v.ontimeupdate = null
  })
}
function scan() {
  run('analyze', async (file, signal, ctx) => {
    const data = await analyzeWithWorker(file, signal, ctx.progress)
    keys.value = data.safeKeyframeIndex
    start.value = keys.value[0] ?? 0
    end.value = video.value!.duration
    return '找到 ' + keys.value.length + ' 个安全切点'
  })
}
const valid = computed(() =>
  mode === 'merge'
    ? files.value.length >= 2 && files.value.length <= 50
    : keys.value.includes(start.value) &&
      end.value > start.value &&
      (keys.value.includes(end.value) || end.value === video.value?.duration),
)
function submit() {
  result.value = ''
  run('remux', async (file, signal, ctx) => {
    await runContainerInWorker(
      {
        file,
        folder: await folder(signal, mode),
        action: mode,
        format: 'mp4',
        selectedIds: [],
        acknowledgeUnlisted: false,
        range: { start: start.value, end: end.value },
        mergeFiles: [...files.value],
        allowAacPreroll: allow.value,
      },
      signal,
      {
        onProgress: ctx.progress,
        onOutput(o) {
          result.value = o.filename + ' · ' + humanBytes(o.bytes)
          ctx.checkpoint(o.filename)
        },
      },
    )
    return '已完成深度校验'
  })
}
</script>
<template>
  <div class="cols">
    <div v-if="mode === 'merge'" class="panel">
      <h3>合并顺序 · {{ files.length }} / 50</h3>
      <label
        >追加视频（可多选）<input
          type="file"
          multiple
          accept=".mp4,.mov,.m4v"
          :disabled="!media"
          @change="add"
      /></label>
      <div class="scroll">
        <div class="entry row" v-for="(f, i) in files" :key="i">
          <span class="grow"
            >{{ i + 1 }}. {{ f.name }}<small>{{ humanBytes(f.size) }}</small></span
          >
          <button :disabled="!i" @click="move(i, -1)" aria-label="上移">↑</button
          ><button :disabled="i === files.length - 1" @click="move(i, 1)" aria-label="下移">↓</button
          ><button @click="move(i, 0)">移除</button>
        </div>
      </div>
    </div>
    <div v-else class="panel">
      <h3>截取范围</h3>
      <video v-if="sourceUrl" :src="sourceUrl" controls playsinline preload="metadata" ref="player" />
      <button :disabled="!video" @click="scan">扫描安全切点</button>
      <template v-if="keys.length">
        <label
          >开始（秒）<select v-model="start">
            <option v-for="k in keys" :key="k" :value="k">{{ k.toFixed(3) }}</option>
          </select></label
        >
        <label
          >结束（秒）<select v-model="end">
            <option v-for="k in keys" :key="k" :value="k" :disabled="k <= start">{{ k.toFixed(3) }}</option>
            <option :value="video!.duration">结尾 · {{ video!.duration.toFixed(3) }}</option>
          </select></label
        >
        <button v-if="valid" @click="preview">预览片段</button>
        <strong v-if="valid">片段时长 {{ (end - start).toFixed(3) }} 秒</strong>
        <p v-else>请选择晚于起点的结束时间。</p></template
      >
    </div>
    <div class="panel">
      <h3>无损输出 · MP4</h3>
      <p v-if="mode === 'merge'">
        实验功能。请使用 2 至 50
        个编码配置一致的单视频轨文件，最多八条音轨。要求音画完整对齐，不支持内嵌字幕。接缝处可能存在音频差异。
      </p>
      <p v-else>实验功能。按安全关键帧截取，保留区间内的原始音视频包。暂不支持多音轨和内嵌字幕。</p>
      <label class="check"
        ><input type="checkbox" v-model="allow" />允许排除起点之前的 AAC 预滚包{{
          mode === 'merge' ? '（可选）' : '（如存在）'
        }}</label
      >
      <button
        class="primary"
        :disabled="!valid || (mode === 'trim' && !!video?.audioTracks && !allow)"
        @click="submit"
      >
        {{ mode === 'merge' ? '选择目录并合并' : '保存片段' }}
      </button>
      <p>{{ result }}</p>
    </div>
  </div>
</template>
