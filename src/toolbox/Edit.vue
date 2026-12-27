<script setup lang="ts">
import { direct, writable } from './downloads'
import { computed, ref, shallowRef, watch } from 'vue'
import { media, sourceUrl, video, run, folder, reset } from './session'
import { inspectWithWorker, analyzeWithWorker } from '../lib/worker-client'
import { runContainerInWorker } from '../lib/container-client'
import { makeNamer, splitPattern } from '../lib/output-names'
import { humanBytes, humanTime } from '../lib/format'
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
const details = shallowRef(new Map<File, NonNullable<typeof video.value>>())
const original = shallowRef<File[]>([...files.value])
if (media.value && video.value) details.value.set(media.value, video.value)
const duration = computed(() => files.value.reduce((n, f) => n + (details.value.get(f)?.duration ?? 0), 0))
const complete = computed(() => files.value.every((f) => details.value.has(f)))
const incompatible = computed(() =>
  files.value.findIndex((f) => {
    const info = details.value.get(f)
    return (
      !/\.(mp4|m4v|mov)$/i.test(f.name) ||
      (!!info && (info.videoTracks !== 1 || info.audioTracks > 8 || info.otherTracks > 0))
    )
  }),
)
const mismatch = computed(() => {
  const first = details.value.get(files.value[0])
  return (
    first &&
    files.value.some((f) => {
      const v = details.value.get(f)
      return (
        v &&
        (v.width !== first.width ||
          v.height !== first.height ||
          v.videoCodec !== first.videoCodec ||
          v.audioTracks !== first.audioTracks ||
          v.audioCodec !== first.audioCodec)
      )
    })
  )
})
async function append(items: File[]) {
  if (!items.length) return
  if (items.length + files.value.length > 50) {
    result.value = '最多允许 50 个文件，请减少添加数量。'
    return
  }
  await run(
    'inspect',
    async (_, signal, ctx) => {
      const map = new Map(details.value)
      for (const [i, f] of items.entries()) {
        ctx.progress(i / items.length, '读取 ' + f.name)
        map.set(f, await inspectWithWorker(f, signal))
      }
      signal.throwIfAborted()
      details.value = map
      original.value = [...original.value, ...items]
      files.value = [...files.value, ...items]
      return ''
    },
    items[0],
  )
}
defineExpose({ append })
function add(e: Event) {
  const el = e.target as HTMLInputElement
  void append(Array.from(el.files ?? []))
  el.value = ''
}
function move(i: number, step: number) {
  const next = [...files.value],
    [item] = next.splice(i, 1)
  if (step) next.splice(i + step, 0, item)
  if (!step) {
    const resetList = [...original.value]
    resetList.splice(resetList.indexOf(item), 1)
    original.value = resetList
    const map = new Map(details.value)
    if (!next.includes(item)) map.delete(item)
    details.value = map
  }
  files.value = next
}
const player = ref<HTMLVideoElement>()
watch(start, (t) => {
  if (player.value) player.value.currentTime = t
})
function mark(which: 'start' | 'end') {
  const at = player.value?.currentTime
  if (at === undefined) return
  if (which === 'start') start.value = keys.value.filter((t) => t <= at).at(-1) ?? keys.value[0]
  else end.value = keys.value.find((t) => t >= at && t > start.value) ?? video.value!.duration
}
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
    if (!data.safeKeyframeIndex.length) throw Error('没有可安全截取的关键帧。')
    keys.value = data.safeKeyframeIndex
    start.value = keys.value[0] ?? 0
    end.value = video.value!.duration
    return '找到 ' + keys.value.length + ' 个安全切点'
  })
}
const trimIssue = computed(() => {
  if (mode !== 'trim' || !media.value) return ''
  if (!/\.(mp4|mov|m4v)$/i.test(media.value.name)) return '无损截取仅支持 MP4、M4V 和 MOV。'
  const v = video.value
  if (v && (v.audioTracks > 1 || v.videoTracks !== 1 || v.otherTracks))
    return '截取要求一条视频轨、至多一条音轨且不含其他轨道。请先在转换封装中选择需要保留的轨道。'
  return ''
})
const valid = computed(() =>
  mode === 'merge'
    ? files.value.length >= 2 &&
      files.value.length <= 50 &&
      complete.value &&
      incompatible.value < 0 &&
      !mismatch.value
    : keys.value.includes(start.value) &&
      end.value > start.value &&
      (keys.value.includes(end.value) || end.value === video.value?.duration),
)
function submit() {
  run(
    'remux',
    async (file, signal, ctx) => {
      const target = await folder(signal, mode)
      result.value = ''
      await runContainerInWorker(
        {
          file,
          folder: target,
          action: mode,
          format: 'mp4',
          selectedIds: [],
          acknowledgeUnlisted: false,
          range: { start: start.value, end: end.value },
          mergeFiles: [...files.value],
          allowAacPreroll: allow.value,
          alignAacTail: allow.value,
        },
        signal,
        {
          onProgress: ctx.progress,
          onOutput(o) {
            result.value =
              o.filename +
              ' · ' +
              humanBytes(o.bytes) +
              (o.excludedAacPreroll?.packets
                ? ' · 已排除 ' + o.excludedAacPreroll.packets + ' 个 AAC 预滚包'
                : '') +
              (o.adjustedAacTails?.length
                ? ' · 调整末包 ' +
                  o.adjustedAacTails.length +
                  ' 次，最大 ' +
                  (Math.max(...o.adjustedAacTails.map(Math.abs)) * 1000).toFixed(2) +
                  ' 毫秒'
                : '')
            ctx.checkpoint(o.filename)
          },
        },
      )
      return '已完成深度校验'
    },
    mode === 'merge' ? files.value[0] : media.value,
  )
}
</script>
<template>
  <div class="cols">
    <div v-if="mode === 'merge'" class="panel">
      <h3>合并顺序 · {{ files.length }} / 50</h3>
      <label
        >添加视频 · 可多选或拖入<input
          type="file"
          class="pickerOnly"
          multiple
          accept=".mp4,.mov,.m4v"
          @change="add"
      /></label>
      <div class="scroll">
        <div class="entry row" v-for="(f, i) in files" :key="i">
          <span class="grow"
            >{{ i + 1 }}. {{ f.name
            }}<small
              >{{ humanBytes(f.size) }} · {{ humanTime(details.get(f)?.duration ?? 0) }} ·
              {{ details.get(f)?.width }} × {{ details.get(f)?.height }}</small
            ></span
          >
          <button :disabled="!i" @click="move(i, -1)" aria-label="上移">↑</button
          ><button :disabled="i === files.length - 1" @click="move(i, 1)" aria-label="下移">↓</button
          ><button @click="move(i, 0)">移除</button>
        </div>
      </div>
      <button v-if="files.length > 1" @click="files = [...original]">恢复原顺序</button>
    </div>
    <div v-else class="panel">
      <h3>截取范围</h3>
      <video v-if="sourceUrl" :src="sourceUrl" controls playsinline preload="metadata" ref="player" />
      <p class="warning" v-if="trimIssue">{{ trimIssue }} <a href="#/remux">转换封装 →</a></p>
      <button :disabled="!video || !!trimIssue" @click="scan">扫描安全切点</button>
      <template v-if="keys.length"
        ><div class="row actions">
          <button @click="mark('start')">取当前帧前的安全起点</button
          ><button @click="mark('end')">取当前帧后的安全终点</button>
        </div>
        <div class="row">
          <label class="grow"
            >开始（秒）<select v-model="start">
              <option v-for="k in keys" :key="k" :value="k">{{ k.toFixed(3) }}</option>
            </select></label
          >
          <label class="grow"
            >结束（秒）<select v-model="end">
              <option v-for="k in keys" :key="k" :value="k" :disabled="k <= start">{{ k.toFixed(3) }}</option>
              <option :value="video!.duration">结尾 · {{ video!.duration.toFixed(3) }}</option>
            </select></label
          >
        </div>
        <button v-if="valid" @click="preview">预览片段</button>
        <strong v-if="valid">片段时长 {{ (end - start).toFixed(3) }} 秒</strong>
        <p v-else>请选择晚于起点的结束时间。</p></template
      >
    </div>
    <div class="panel">
      <h3>输出预览 · MP4</h3>
      <template v-if="mode === 'merge'">
        <div class="strip">
          <span v-for="(f, i) in files" :key="i" :style="{ flex: details.get(f)?.duration || 1 }" />
        </div>
        <div class="stat">
          预计合并时长<strong>{{ humanTime(duration) }}</strong>
        </div>
        <div class="stat">
          源文件合计<strong>{{ humanBytes(files.reduce((n, f) => n + f.size, 0)) }}</strong>
        </div>
        <div class="stat">输出文件<strong>frameslice-merged.mp4</strong></div>
        <p v-if="incompatible >= 0" class="warning">
          第 {{ incompatible + 1 }} 段不符合 MP4/MOV
          单视频轨、至多八条音轨且无其他轨道的要求。请移除，或先通过转换封装选择所需轨道。
        </p>
        <p v-else-if="mismatch" class="warning">所选视频的编码、分辨率或音轨不一致，请移除不兼容文件。</p>
        <p v-else-if="!complete" class="warning">存在无法读取的视频，请移除后重新添加。</p>
      </template>
      <template v-else-if="valid && video && media">
        <div class="range">
          <div
            :style="{
              marginLeft: (100 * start) / video.duration + '%',
              width: (100 * (end - start)) / video.duration + '%',
            }"
          />
        </div>
        <div class="stat">
          保留区间<strong>{{ start.toFixed(3) }} – {{ end.toFixed(3) }} 秒</strong>
        </div>
        <div class="stat">
          按源平均码率估算<strong>约 {{ humanBytes((media.size * (end - start)) / video.duration) }}</strong>
        </div>
        <div class="stat">
          输出文件<strong>{{ makeNamer(media.name, splitPattern, 'mp4')(start, 0) }}</strong>
        </div>
      </template>
      <p v-if="mode === 'merge'">
        实验功能。请使用 2 至 50 个编码配置一致的 MP4、MOV 或 M4V
        文件。音视频须从零开始，不支持内嵌字幕。以画面时长为准，预估可能包含音轨填充。
      </p>
      <p v-else>
        实验功能。按安全关键帧截取，保留区间内的原始音视频包。按包起点保留区间内音频，首个音频包可能略晚于画面。暂不支持多音轨和内嵌字幕。
      </p>
      <label v-if="mode === 'merge' && files.some((f) => details.get(f)?.audioTracks)" class="check"
        ><input type="checkbox" v-model="allow" />允许排除播放前的 AAC 预滚包，并把末包时长对齐画面（最多一个
        AAC 包且不超过 50 毫秒）。接缝可能有轻微听感差异。</label
      >
      <button class="primary wide" :disabled="!valid || !writable || !!trimIssue" @click="submit">
        {{ mode === 'merge' ? (direct ? '选择目录并合并' : '合并视频') : '保存片段' }}
      </button>
      <p>{{ result }}</p>
    </div>
  </div>
</template>
