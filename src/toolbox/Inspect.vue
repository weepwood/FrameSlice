<script setup lang="ts">
import { ref, watch } from 'vue'
import { media, video, container, run } from './session'
import { analyzeWithWorker } from '../lib/worker-client'
import { downloadBlob } from '../lib/storage'
import { baseName, humanBytes, humanTime } from '../lib/format'
import type { KeyframeStatistics } from '../lib/keyframe-stats.mjs'
defineProps<{ mode: 'info' | 'keys' }>()
const report = ref<KeyframeStatistics>()
watch(media, () => (report.value = undefined))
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
        <div class="entry">文件大小　{{ humanBytes(media.size) }}</div>
        <div class="entry">时长　{{ humanTime(video?.duration || container?.duration || 0) }}</div>
        <template v-if="video"
          ><div class="entry">画面　{{ video.width }} × {{ video.height }} · {{ video.videoCodec }}</div>
          <div class="entry">音频　{{ video.audioCodec || '未识别' }} · {{ video.audioTracks }} 轨</div>
          <div class="entry">本机视频解码　{{ video.hasDecodableVideo ? '可用' : '不可用' }}</div></template
        >
        <div class="row actions">
          <button class="primary" @click="save">下载信息 JSON</button><a href="#/keys">分析关键帧 →</a>
        </div>
      </template>
    </div>
    <div class="panel">
      <h3>容器轨道 · {{ container?.tracks.length || 0 }}</h3>
      <div class="entry" v-for="t in container?.tracks" :key="t.id">
        {{ t.kind }} · {{ t.codecLabel }} · {{ t.language }}<small>{{ t.name }} {{ t.detail }}</small>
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
          <button @click="save">下载分析 JSON</button><a href="#/trim">截取片段 →</a>
        </div></template
      >
    </div>
    <div class="panel">
      <h3>视频码率分布</h3>
      <template v-if="report"
        >平均 {{ report.averageVideoMbps.toFixed(2) }} Mbps · 峰值 {{ report.peakWindowMbps.toFixed(2) }} Mbps
        <div class="chart">
          <span
            v-for="(b, i) in report.bitrateBins"
            :key="i"
            :style="{ height: (100 * b) / Math.max(...report.bitrateBins, 0.001) + '%' }"
            :title="String(b)"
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
