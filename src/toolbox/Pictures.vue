<script setup lang="ts">
import { direct, writable, canCapture } from './downloads'
import { computed, ref, watch, onUnmounted } from 'vue'
import { video, media, run, folder, reset } from './session'
import { runWorkerJob } from '../lib/worker-client'
import { createStoryboard } from '../lib/storyboard'
import { downloadBlob, saveBlob } from '../lib/storage'
import { baseName, plannedFrameCount } from '../lib/format'
import type { FrameFormat, FrameWidth, FrameStrategy, FrameSnapshot } from '../lib/frames'
const { mode } = defineProps<{ mode: 'frames' | 'smart' | 'sheet' }>()
const start = ref(0),
  end = ref(0),
  step = ref(1),
  strategy = ref<FrameStrategy>(mode === 'smart' ? 'sharpest' : 'interval')
const dedup = ref(mode === 'smart'),
  format = ref<FrameFormat>('image/jpeg'),
  width = ref<FrameWidth>(mode === 'sheet' ? 1280 : 0)
const sheetWidth = ref<1280 | 1920 | 2560>(1920)
const lightbox = ref<HTMLDialogElement>(),
  enlarged = ref('')
function zoom(url: string) {
  enlarged.value = url
  lightbox.value?.showModal()
}
const layout = ref('4×3'),
  stamp = ref(true),
  columns = computed(() => Number(layout.value[0]) as 2 | 3 | 4)
const interval = computed(() =>
  strategy.value === 'keyframes'
    ? Math.max(0.1, end.value - start.value)
    : mode === 'sheet'
      ? Math.max(0.1, (end.value - start.value) / (columns.value * Number(layout.value[2])))
      : step.value,
)
const count = computed(() =>
  !canCapture || !video.value?.hasDecodableVideo
    ? 0
    : plannedFrameCount(video.value?.duration ?? 0, interval.value, start.value, end.value),
)
const shots = ref<(FrameSnapshot & { url: string; selected: boolean })[]>([])
const chosen = computed(() => shots.value.filter((s) => s.selected))
const sheet = ref(''),
  blob = ref<Blob>()
watch(
  video,
  (v) => {
    start.value = 0
    end.value = v ? Math.floor(v.duration * 1000) / 1000 : 0
    step.value = mode === 'smart' ? Math.max(1, Math.ceil(end.value / 12)) : 1
  },
  { immediate: true },
)
function clear() {
  for (const s of shots.value) URL.revokeObjectURL(s.url)
  shots.value = []
  if (sheet.value) URL.revokeObjectURL(sheet.value)
  sheet.value = ''
  blob.value = undefined
}
watch([media, start, end, step, strategy, dedup, width, format, layout, stamp, sheetWidth], () => {
  clear()
  reset()
})
onUnmounted(clear)
function generate(save: boolean) {
  run('frames', async (file, signal, ctx) => {
    const target = save ? await folder(signal, mode) : null
    clear()
    let missed = 0,
      filtered = 0
    const result = await runWorkerJob(
      {
        file,
        folder: target,
        mode: 'frames',
        samplePreview: !save,
        duration: video.value!.duration,
        interval: interval.value,
        startTime: start.value,
        endTime: end.value,
        format: format.value,
        width: width.value,
        quality: 0.92,
        strategy: strategy.value,
        deduplicate: dedup.value,
        candidates: 3,
        sceneThreshold: 0.24,
      },
      signal,
      {
        onProgress: ctx.progress,
        onSegment() {},
        onSaved: ctx.checkpoint,
        onMissed() {
          missed++
        },
        onFiltered() {
          filtered++
        },
        onPreview(s) {
          if (shots.value.length < 12)
            shots.value.push({ ...s, url: URL.createObjectURL(s.blob), selected: true })
        },
      },
    )
    if (!result.count) throw Error('没有可用画面，请调整时间区间或关闭去重。')
    if (mode === 'sheet') {
      const sheetBlob = await createStoryboard(
        shots.value,
        file.name,
        columns.value,
        stamp.value,
        sheetWidth.value,
      )
      signal.throwIfAborted()
      blob.value = sheetBlob
      sheet.value = URL.createObjectURL(sheetBlob)
    }
    if (missed) ctx.partial('部分画面无法解码')
    return (
      (save ? '已保存 ' : '已采样 ') +
      result.count +
      ' 张 · 过滤 ' +
      filtered +
      ' 张 · 缺失 ' +
      missed +
      ' 张'
    )
  })
}
function toggleAll() {
  const select = chosen.value.length !== shots.value.length
  for (const s of shots.value) s.selected = select
}
function saveChosen() {
  run('frames', async (_, signal, ctx) => {
    const target = await folder(signal, mode)
    let i = 0
    for (const s of chosen.value) {
      await saveBlob(target, s.name, s.blob, signal)
      ctx.checkpoint(s.name)
      ctx.progress(++i / chosen.value.length, '保存图片')
    }
    return '已保存 ' + i + ' 张图片'
  })
}
</script>
<template>
  <div class="cols">
    <div class="panel">
      <h3>{{ mode === 'sheet' ? '拼图布局' : mode === 'smart' ? '画面筛选' : '采样设置' }}</h3>
      <div class="row">
        <label>起点（秒）<input type="number" min="0" step=".001" v-model.number="start" /></label>
        <label>终点（秒）<input type="number" min="0" step=".001" v-model.number="end" /></label>
      </div>
      <template v-if="mode === 'sheet'">
        <label
          >列数 × 行数<select v-model="layout">
            <option>2×2</option>
            <option>3×2</option>
            <option>3×3</option>
            <option>4×3</option>
          </select></label
        >
        <label
          >拼图宽度<select v-model.number="sheetWidth">
            <option v-for="n in [1280, 1920, 2560]" :key="n" :value="n">{{ n }} px</option>
          </select></label
        >
        <label class="check"><input type="checkbox" v-model="stamp" />显示时间戳</label>
        <small>按时间均匀取样，最小间隔 0.1 秒。短视频可能不足一整页。</small>
      </template>
      <template v-else>
        <template v-if="mode === 'smart'"
          ><label
            >筛选策略<select v-model="strategy">
              <option value="sharpest">每组 3 张，取最清晰画面</option>
              <option value="scene">检测场景变化</option>
              <option value="keyframes">关键帧</option>
            </select></label
          >
          <label class="check"><input type="checkbox" v-model="dedup" />去除相似画面</label></template
        >
        <label v-if="strategy !== 'keyframes'"
          >间隔（秒）<input type="number" min=".1" step=".1" v-model.number="step"
        /></label>
        <div class="row presets" v-if="strategy !== 'keyframes'">
          <button v-for="n in [1, 5, 10, 30]" :key="n" :aria-pressed="step === n" @click="step = n">
            {{ n }} 秒
          </button>
        </div>
        <div class="row">
          <label class="grow"
            >格式<select v-model="format">
              <option value="image/jpeg">JPEG</option>
              <option value="image/png">PNG</option>
              <option value="image/webp">WebP</option>
            </select></label
          >
          <label class="grow"
            >宽度<select v-model.number="width">
              <option :value="0">原始尺寸</option>
              <option>1280</option>
              <option>1920</option>
              <option>3840</option>
            </select></label
          >
        </div>
      </template>
      <small v-if="strategy === 'keyframes'"
        >按视频实际关键帧采样。均匀预览最多 12 张，全部导出按实际数量处理。</small
      ><small v-else>预计 {{ count }} 个采样点 · 均匀预览最多 12 张，批量上限 10,000 张</small>
      <p class="warning" v-if="video?.hasDecodableVideo && canCapture && !count">
        请检查起止时间、间隔和采样数量。
      </p>
      <div class="row actions">
        <button :disabled="!count" :class="{ primary: mode === 'sheet' }" @click="generate(false)">
          {{ mode === 'sheet' ? '生成拼图' : '生成预览' }}
        </button>
        <button
          v-if="mode !== 'sheet'"
          :disabled="!writable || !count"
          class="primary"
          @click="generate(true)"
        >
          {{ direct ? '全部导出到目录' : '全部导出' }}
        </button>
      </div>
    </div>
    <div class="panel">
      <h3>{{ mode === 'sheet' ? '分镜预览' : '画面预览 · ' + shots.length }}</h3>
      <p v-if="!shots.length">
        选择视频并设置采样范围后生成预览。{{
          mode === 'sheet' ? '拼图可下载为 JPEG。' : '点击画面选择，点击放大可检查细节。'
        }}
      </p>
      <template v-if="mode === 'sheet'"
        ><button class="sheet" v-if="sheet" @click="zoom(sheet)" aria-label="放大分镜图">
          <img :src="sheet" alt="分镜图" /></button
        ><small v-if="sheet">{{ sheetWidth }} px · JPEG · {{ shots.length }} 张</small>
        <button
          v-if="blob"
          class="primary wide"
          @click="downloadBlob(blob, baseName(media!.name) + '_sheet.jpg')"
        >
          下载拼图
        </button></template
      >
      <template v-else-if="shots.length">
        <div class="thumbs">
          <div class="still" v-for="s in shots" :key="s.name">
            <button
              :class="{ chosen: s.selected }"
              :aria-pressed="s.selected"
              @click="s.selected = !s.selected"
            >
              <img :src="s.url" :alt="s.name" /><small
                >{{ s.selected ? '✓ ' : '' }}{{ s.timestamp.toFixed(2) }} s</small
              ></button
            ><button class="zoom" aria-label="放大画面" @click="zoom(s.url)">⤢</button>
          </div>
        </div>
        <div class="row actions">
          <button @click="toggleAll">{{ chosen.length === shots.length ? '取消全选' : '全选' }}</button
          ><button class="primary" :disabled="!writable || !chosen.length" @click="saveChosen">
            保存选中（{{ chosen.length }}）
          </button>
          <button v-if="chosen.length === 1" @click="downloadBlob(chosen[0].blob, chosen[0].name)">
            单张下载
          </button>
        </div>
      </template>
    </div>
    <dialog ref="lightbox" @click="lightbox?.close()">
      <img :src="enlarged || undefined" alt="画面大图" /><button>关闭</button>
    </dialog>
  </div>
</template>
