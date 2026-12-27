<script setup lang="ts">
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
const layout = ref('3×3'),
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
  plannedFrameCount(video.value?.duration ?? 0, interval.value, start.value, end.value),
)
const shots = ref<(FrameSnapshot & { url: string; selected: boolean })[]>([])
const chosen = computed(() => shots.value.filter((s) => s.selected))
const sheet = ref(''),
  blob = ref<Blob>()
watch(
  video,
  (v) => {
    start.value = 0
    end.value = v?.duration ?? 0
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
watch([media, start, end, step, strategy, dedup, width, format, layout, stamp], () => {
  clear()
  reset()
})
onUnmounted(clear)
function generate(save: boolean) {
  clear()
  run('frames', async (file, signal, ctx) => {
    const target = save ? await folder(signal, mode) : null
    let missed = 0,
      filtered = 0
    const result = await runWorkerJob(
      {
        file,
        folder: target,
        mode: 'frames',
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
      blob.value = await createStoryboard(shots.value, file.name, columns.value, stamp.value)
      sheet.value = URL.createObjectURL(blob.value)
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
        <label>起点（秒）<input type="number" min="0" step=".1" v-model.number="start" /></label>
        <label>终点（秒）<input type="number" min="0" step=".1" v-model.number="end" /></label>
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
        >按视频实际关键帧采样。超过 30 张请缩小范围或直接导出，界面最多显示 12 张。</small
      ><small v-else>预计 {{ count }} 个采样点 · 预览上限 12 张，批量上限 10,000 张</small>
      <p class="warning" v-if="video && !count">请检查起止时间、间隔和采样数量。</p>
      <div class="row actions">
        <button
          :disabled="!count || (count > 12 && strategy !== 'keyframes')"
          :class="{ primary: mode === 'sheet' }"
          @click="generate(false)"
        >
          {{ mode === 'sheet' ? '生成拼图' : '生成预览' }}
        </button>
        <button v-if="mode !== 'sheet'" :disabled="!count" class="primary" @click="generate(true)">
          全部导出到目录
        </button>
      </div>
    </div>
    <div class="panel">
      <h3>{{ mode === 'sheet' ? '分镜预览' : '画面预览 · ' + shots.length }}</h3>
      <p v-if="!shots.length">
        选择视频并设置采样范围后生成预览。{{
          mode === 'sheet' ? '拼图可下载为 JPEG。' : '点击画面可以调整选择。'
        }}
      </p>
      <template v-if="mode === 'sheet'"
        ><img v-if="sheet" :src="sheet" alt="分镜图" />
        <button v-if="blob" class="primary" @click="downloadBlob(blob, baseName(media!.name) + '_sheet.jpg')">
          下载拼图
        </button></template
      >
      <template v-else-if="shots.length">
        <div class="thumbs">
          <button
            v-for="s in shots"
            :key="s.name"
            :class="{ chosen: s.selected }"
            :aria-pressed="s.selected"
            @click="s.selected = !s.selected"
          >
            <img :src="s.url" :alt="s.name" /><small
              >{{ s.selected ? '✓ ' : '' }}{{ s.timestamp.toFixed(2) }} s</small
            >
          </button>
        </div>
        <div class="row actions">
          <button :disabled="!chosen.length" @click="saveChosen">保存选中（{{ chosen.length }}）</button>
          <button v-if="chosen.length === 1" @click="downloadBlob(chosen[0].blob, chosen[0].name)">
            单张下载
          </button>
        </div>
      </template>
    </div>
  </div>
</template>
