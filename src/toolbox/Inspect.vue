<script setup lang="ts">
import { ref, watch, computed } from 'vue'
import { media, video, container, run } from './session'
import { analyzeWithWorker } from '../lib/worker-client'
import { downloadBlob } from '../lib/storage'
import { baseName, humanBytes, humanTime } from '../lib/format'
import type { KeyframeStatistics } from '../lib/keyframe-stats.mjs'
defineProps<{ mode: 'info' | 'keys' }>()
const report = ref<KeyframeStatistics>()
const range = ref(0)
const duration = computed(() => video.value?.duration || container.value?.duration || 0)
const span = computed(() => Math.min(range.value || duration.value, duration.value))
const bins = computed(() => {
  const bins = Array<number>(32).fill(0)
  if (report.value && span.value > 0)
    for (const t of report.value.keyframeIndex) {
      if (t >= 0 && t < span.value) bins[Math.floor((32 * t) / span.value)]++
    }
  return bins
})
watch(media, () => {
  report.value = undefined
  range.value = 0
})
function analyze() {
  run('analyze', async (file, signal, ctx) => {
    report.value = await analyzeWithWorker(file, signal, ctx.progress)
    return '关键帧扫描完成'
  })
}
function save() {
  const data = report.value ?? { video: video.value, container: container.value }
  downloadBlob(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
    baseName(media.value!.name) + (report.value ? '_keys' : '_info') + '.json',
  )
}
</script>
<template>
  <div v-if="mode === 'info'" class="cols">
    <div class="panel">
      <h3>媒体参数</h3>
      <p v-if="!media">选择文件后自动读取容器与编码信息。</p>
      <template v-else>
        <div class="stat">
          文件大小<strong>{{ humanBytes(media.size) }}</strong>
        </div>
        <div class="stat">
          文件扩展名<strong>{{
            media.name.includes('.') ? media.name.split('.').pop()?.toUpperCase() : '未知'
          }}</strong>
        </div>
        <div class="stat" v-if="duration > 0">
          平均总码率<strong>{{ ((8 * media.size) / duration / 1e6).toFixed(2) }} Mbps</strong>
        </div>
        <div class="entry">时长　{{ humanTime(video?.duration || container?.duration || 0) }}</div>
        <template v-if="video"
          ><div class="entry">画面　{{ video.width }} × {{ video.height }} · {{ video.videoCodec }}</div>
          <div class="entry">音频　{{ video.audioCodec || '未识别' }} · {{ video.audioTracks }} 轨</div>
          <div class="entry">本机视频解码　{{ video.hasDecodableVideo ? '可用' : '不可用' }}</div></template
        >
        <div class="row actions">
          <button :disabled="!video && !container" class="primary" @click="save">下载信息 JSON</button
          ><a href="#/keys">分析关键帧 →</a>
        </div>
      </template>
    </div>
    <div class="panel">
      <h3>容器轨道 · {{ container?.tracks.length || 0 }}</h3>
      <div class="entry" v-for="t in container?.tracks" :key="t.id">
        {{ { audio: '音频', video: '视频', subtitle: '字幕' }[t.kind] }} · {{ t.codecLabel }} · {{ t.language
        }}<small>{{ t.name }} {{ t.detail }}</small>
      </div>
      <div class="row actions" v-if="container">
        <a v-if="container.tracks.some((t) => t.kind === 'audio' && t.selectable)" href="#/audio"
          >提取音频 →</a
        >
        <a v-if="container.tracks.some((t) => t.kind === 'subtitle' && t.selectable)" href="#/subtitle"
          >提取字幕 →</a
        >
        <a v-if="video" href="#/frames">视频抽帧 →</a>
      </div>
      <p class="warning" v-for="w in container?.warnings" :key="w">{{ w }}</p>
    </div>
  </div>
  <div class="cols" v-else>
    <div class="panel">
      <h3>关键帧扫描</h3>
      <p>扫描视频包和随机访问点，计算码率分布及最长关键帧间隔。大文件需要一些时间。</p>
      <button :disabled="!video" class="primary" @click="analyze">开始分析</button>
      <template v-if="report"
        ><div class="entry">{{ report.videoPackets }} 个视频包 · {{ report.keyframeCount }} 个关键帧</div>
        <div class="entry">最长 GOP　{{ report.maxGopSeconds.toFixed(3) }} 秒</div>
        <div class="entry">安全切点　{{ report.safeKeyframeIndex.length }} 个</div>
        <p v-for="w in report.warnings" :key="w" class="warning">{{ w }}</p>
        <div class="row actions">
          <button @click="save">下载分析 JSON</button><a href="#/trim">截取片段 →</a
          ><a href="#/split">视频分割 →</a>
        </div></template
      >
    </div>
    <div class="panel">
      <h3>关键帧分布</h3>
      <template v-if="report">
        <label
          >显示范围<select v-model.number="range">
            <option :value="0">全片</option>
            <option v-for="n in [60, 300, 600]" :key="n" :value="n" :disabled="duration <= n">
              前 {{ n }} 秒
            </option>
          </select></label
        >
        <div class="chart distribution">
          <span
            v-for="(n, i) in bins"
            :key="i"
            :title="((span * i) / 32).toFixed(2) + ' 秒起 · ' + n + ' 个关键帧'"
            :style="{ height: (100 * n) / Math.max(1, ...bins) + '%', opacity: n ? 1 : 0.15 }"
          />
        </div>
        <div class="stat">
          0 – {{ span.toFixed(2) }} 秒<strong>{{ bins.reduce((a, b) => a + b, 0) }} 个关键帧</strong>
        </div>
        <h3>全片视频码率</h3>
      </template>
      <template v-if="report"
        >平均 {{ report.averageVideoMbps.toFixed(2) }} Mbps · 峰值 {{ report.peakWindowMbps.toFixed(2) }} Mbps
        <div class="chart">
          <span
            v-for="(b, i) in report.bitrateBins"
            :key="i"
            :style="{ height: (100 * b) / Math.max(...report.bitrateBins, 0.001) + '%' }"
            :title="b + ' Mbps'"
          />
        </div>
        <h3>安全切点（秒）</h3>
        <div class="scroll">
          {{
            report.safeKeyframeIndex
              .slice(0, 300)
              .map((t) => t.toFixed(3))
              .join('　')
          }}
        </div>
        <small>最多展示 300 个，完整索引可下载。</small></template
      >
      <p v-else>分析完成后显示码率和安全切点。</p>
    </div>
  </div>
</template>
