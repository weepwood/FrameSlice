<script setup lang="ts">
import { canListen } from './downloads'
import { ref, computed, watch, onUnmounted } from 'vue'
import {
  transcriptSource,
  captionName,
  cues,
  dirty,
  media,
  video,
  run,
  error,
  reset,
  container,
  sourceUrl,
  open,
} from './session'
import {
  parseSubtitles,
  toSRT,
  toVTT,
  fmt,
  lintCue,
  chunksToCues,
  round3,
  type Chunk,
  type Cue,
} from '../../apps/caption-studio/src/lib/captions'
import { downloadBlob } from '../lib/storage'
import { baseName, friendlyError } from '../lib/format'
const { mode } = defineProps<{ mode: 'proof' | 'convert' | 'speech' }>()
const model = ref('tiny'),
  language = ref(''),
  device = ref('auto')
const format = ref<'srt' | 'vtt'>(mode === 'convert' ? 'vtt' : 'srt'),
  shift = ref(0),
  index = ref(0)
const audioTracks = computed(() => container.value?.tracks.filter((t) => t.kind === 'audio') ?? [])
const audioId = ref('')
watch(audioTracks, (list) => (audioId.value = list[0]?.id ?? ''), { immediate: true })
const player = ref<HTMLVideoElement>()
const copied = ref(false)
const time = ref(0)
const cue = computed(() => cues.value[index.value])
const visible = computed(() => mode !== 'speech' || (transcriptSource.value === media.value && !!media.value))
const backup = ref<Cue>()
const firstVisible = computed(() => Math.floor(index.value / 50) * 50)
const issueCount = computed(() => cues.value.filter((c, i) => lintCue(c, cues.value[i + 1]).length).length)
watch(media, () => {
  time.value = 0
})
function undo() {
  if (cue.value && backup.value) {
    Object.assign(cue.value, backup.value)
    dirty.value = true
  }
}
function playCue() {
  const v = player.value
  if (!v || !cue.value || invalid.value) return
  if (v.duration <= cue.value.start) {
    error.value = '此条字幕超出了参考视频时长'
    return
  }
  reset()
  v.currentTime = cue.value.start
  v.ontimeupdate = () => {
    time.value = v.currentTime
    if (v.currentTime >= cue.value.end) {
      v.pause()
      v.ontimeupdate = null
    }
  }
  void v.play().catch(() => {
    error.value = '浏览器无法播放这个参考文件'
  })
}
watch(cue, () => {
  if (player.value) {
    player.value.pause()
    player.value.ontimeupdate = null
  }
})
function reference(e: Event) {
  const el = e.target as HTMLInputElement
  if (el.files?.[0]) void open(el.files[0])
  el.value = ''
}
async function copyText() {
  try {
    await navigator.clipboard.writeText(output.value)
    copied.value = true
  } catch {
    error.value = '浏览器没有授予剪贴板权限，请下载字幕文件。'
  }
}
function applyShift() {
  if (!shift.value || invalid.value) return
  cues.value = adjusted.value
  shift.value = 0
  dirty.value = true
}
watch(cue, (c) => (backup.value = c ? { ...c } : undefined), { immediate: true })
const labels = { empty: '空文本', time: '时间无效', overlap: '时间重叠', fast: '阅读过快', long: '文本过长' }
const adjusted = computed(() =>
  cues.value.map((c) => ({ ...c, start: round3(c.start + shift.value), end: round3(c.end + shift.value) })),
)
const invalid = computed(
  () =>
    !Number.isFinite(shift.value) ||
    adjusted.value.some(
      (c, i) =>
        !c.text.trim() ||
        !Number.isFinite(cues.value[i].start) ||
        !Number.isFinite(cues.value[i].end) ||
        !Number.isFinite(c.start) ||
        !Number.isFinite(c.end) ||
        c.start < 0 ||
        c.end <= c.start ||
        c.start < (adjusted.value[i - 1]?.start ?? 0),
    ),
)
const output = computed(() => (invalid.value ? '' : (format.value === 'srt' ? toSRT : toVTT)(adjusted.value)))
const replaceOK = () => !dirty.value || window.confirm('字幕尚未下载，继续将替换当前草稿。')
watch(output, () => (copied.value = false))
let loadToken = 0
onUnmounted(() => loadToken++)
function load(e: Event) {
  const input = e.target as HTMLInputElement,
    file = input.files?.[0]
  input.value = ''
  if (file) void importFile(file)
}
defineExpose({ importFile })
async function importFile(file: File) {
  if (!file || !replaceOK()) return
  const token = ++loadToken
  reset()
  try {
    if (file.size > 4194304) throw Error('字幕文件不能超过 4 MB。')
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(await file.arrayBuffer())
    if (token !== loadToken) return
    const parsed = parseSubtitles(raw)
    if (!parsed.length || parsed.length !== raw.split('-->').length - 1)
      throw Error('字幕存在空行、无效时间或无法解析的条目，请核对后重新导入。')
    cues.value = parsed
    index.value = shift.value = 0
    dirty.value = false
    transcriptSource.value = undefined
    captionName.value = file.name
    if (mode === 'convert') format.value = /\.vtt$/i.test(file.name) ? 'srt' : 'vtt'
  } catch (e) {
    if (token === loadToken) error.value = friendlyError(e)
  }
}
function transcribe() {
  if (!replaceOK()) return
  run('transcribe', async (file, signal, ctx) => {
    const url = import.meta.env.BASE_URL + 'caption/caption-workspace.js'
    ctx.progress(0, '正在加载本地识别引擎')
    const api = await import(/* @vite-ignore */ url)
    signal.throwIfAborted()
    const worker: Worker = api.createTranscriptionWorker()
    const chunks: Chunk[] = []
    try {
      await new Promise<void>((resolve, reject) => {
        signal.addEventListener('abort', () => reject(signal.reason), { once: true })
        worker.onerror = (e) => reject(Error(e.message || '无法启动识别引擎'))
        worker.onmessage = ({ data: d }) => {
          if (d.type === 'error') reject(Error(d.message))
          if (d.type === 'loading') ctx.progress(d.progress / 100, '正在下载模型')
          if (d.type === 'progress')
            ctx.progress(
              d.total ? d.processed / d.total : 0,
              d.stage === 'extracting' ? '提取音频' : '识别语音',
            )
          if (d.type === 'segments') chunks.push(...d.chunks)
          if (d.type === 'done') resolve()
        }
        worker.postMessage({
          type: 'transcribe',
          file,
          jobId: 1,
          audioId: audioId.value,
          model: 'onnx-community/whisper-' + model.value,
          device: device.value,
          language: language.value || null,
        })
      })
      signal.throwIfAborted()
      const parsed = chunksToCues(chunks, 36, video.value?.duration)
      if (!parsed.length) throw Error('未检测到可识别的语音。')
      cues.value = parsed
      dirty.value = true
      transcriptSource.value = file
      captionName.value = file.name
      return '已生成 ' + parsed.length + ' 条字幕，请校对后下载'
    } finally {
      worker.terminate()
    }
  })
}
function download() {
  if (!output.value) return
  downloadBlob(
    new Blob([output.value], { type: 'text/plain;charset=utf-8' }),
    baseName(captionName.value) + '_' + mode + '.' + format.value,
  )
  dirty.value = false
}
</script>
<template>
  <div class="cols">
    <div class="panel">
      <template v-if="mode === 'speech'">
        <h3>转录设置</h3>
        <label class="check track" v-for="t in audioTracks" :key="t.id"
          ><input type="radio" v-model="audioId" :value="t.id" />{{
            t.name || '音轨 ' + t.id.split(':')[1]
          }}
          · {{ t.language }} · {{ t.codecLabel }} · {{ t.detail }}</label
        >
        <p v-if="container && !audioTracks.length" class="warning">未找到音轨，请更换媒体文件。</p>
        <label
          >识别模型<select v-model="model">
            <option value="tiny">Whisper Tiny · 快速</option>
            <option value="base">Whisper Base · 均衡</option>
            <option value="small">Whisper Small · 高精度</option>
          </select></label
        >
        <label
          >语音语言<select v-model="language">
            <option value="">自动检测</option>
            <option value="chinese">中文</option>
            <option value="english">英语</option>
            <option value="japanese">日语</option>
            <option value="korean">韩语</option>
          </select></label
        >
        <label
          >计算设备<select v-model="device">
            <option value="auto">自动</option>
            <option value="wasm">CPU · WASM</option>
            <option value="webgpu">WebGPU</option>
          </select></label
        >
        <p>首次使用需联网下载模型，识别在本地进行。长视频建议在专业工作台分段处理。</p>
        <button
          :disabled="!canListen || !media || (!!container && !audioTracks.length)"
          class="primary wide"
          @click="transcribe"
        >
          开始识别
        </button>
      </template>
      <template v-else
        ><h3>{{ mode === 'proof' ? '逐条校对' : '字幕文件' }}</h3>
        <div class="stat" v-if="captionName">
          {{ captionName }}<strong>{{ cues.length }} 条</strong>
        </div>
        <label
          >UTF-8 · SRT / VTT · 最大 4 MB<input
            type="file"
            class="pickerOnly"
            accept=".srt,.vtt"
            @change="load"
        /></label>
        <label v-if="mode === 'convert'"
          >整体偏移（秒）<input type="number" step=".1" v-model.number="shift"
        /></label>
        <button v-if="mode === 'convert' && shift" :disabled="invalid || !cues.length" @click="applyShift">
          将偏移应用到校对草稿
        </button>
        <template v-if="mode === 'proof' && cue">
          <div class="row">
            <button :disabled="!index" @click="index--">上一条</button
            ><strong class="grow">{{ index + 1 }} / {{ cues.length }}</strong
            ><button :disabled="index === cues.length - 1" @click="index++">下一条</button>
          </div>
          <div @input="dirty = true">
            <div class="row">
              <label>开始（秒）<input type="number" min="0" step=".001" v-model.number="cue.start" /></label
              ><label>结束（秒）<input type="number" min="0" step=".001" v-model.number="cue.end" /></label>
            </div>
            <label>字幕正文<textarea rows="4" v-model="cue.text" /></label>
          </div>
          <p v-for="issue in lintCue(cue, cues[index + 1])" :key="issue" class="warning">
            {{ labels[issue] }}
          </p>
          <div class="row actions">
            <button @click="undo">撤销本条修改</button
            ><button :disabled="!sourceUrl || invalid" @click="playCue">试听本条</button>
          </div>
          <small>编辑会立即更新草稿，离开本条前可撤销。</small></template
        >
        <p>工具间共享本次字幕草稿。导出仅保留时间和正文，样式及定位信息可能丢失。</p>
        <a href="?workbench#captions" target="_blank" rel="noopener">打开完整字幕编辑器 ↗</a>
      </template>
    </div>
    <div class="panel">
      <h3>{{ mode === 'proof' ? '校对预览' : '字幕预览' }} · {{ visible ? cues.length : 0 }} 条</h3>
      <template v-if="mode === 'proof'">
        <div class="monitor" v-if="sourceUrl">
          <video
            controls
            ref="player"
            preload="metadata"
            playsinline
            :src="sourceUrl"
            @timeupdate="time = player?.currentTime ?? 0"
          /><strong v-if="cue && time >= cue.start && time < cue.end">{{ cue.text }}</strong>
        </div>
        <label
          >参考视频 · {{ media?.name || '可选'
          }}<input type="file" class="pickerOnly" accept="video/*" @change="reference"
        /></label>
        <small>共 {{ issueCount }} 条需要留意 · 时间、重叠、语速与长度检查</small>
      </template>
      <p v-if="!visible && cues.length">
        上次字幕保留在 <a href="#/proof">校对草稿</a> 中。当前文件还没有转录结果。
      </p>
      <p v-if="!cues.length">生成或导入字幕后可在这里核对文本及时间。</p>
      <template v-else-if="visible">
        <strong>{{ captionName }}</strong
        ><small v-if="dirty">草稿尚未下载，关闭页面后将丢失。</small>
        <p v-if="invalid" class="warning">请检查空文本、负时间、时间顺序和偏移量。</p>
        <div class="stat">
          输出文件<strong>{{ baseName(captionName) }}_{{ mode }}.{{ format }}</strong>
        </div>
        <div class="row actions">
          <select aria-label="导出格式" v-model="format">
            <option value="srt">SRT</option>
            <option value="vtt">WebVTT</option>
          </select>
          <button class="primary" :disabled="invalid" @click="download">下载字幕</button>
          <a v-if="mode !== 'proof'" href="#/proof" @click="mode === 'convert' && !invalid && applyShift()">{{
            shift ? '应用偏移并校对' : '校对'
          }}</a>
        </div>
        <button v-if="mode === 'convert'" :disabled="invalid" class="wide" @click="copyText">
          {{ copied ? '已复制' : '复制完整转换文本' }}
        </button>
        <div v-if="mode === 'proof'" class="scroll">
          <button
            v-for="(c, i) in cues.slice(firstVisible, firstVisible + 50)"
            :key="c.id"
            class="cue"
            :aria-pressed="index === i + firstVisible"
            @click="index = i + firstVisible"
          >
            {{ Number.isFinite(c.start) ? fmt(c.start) : '时间待修正' }}　{{ c.text }}
          </button>
        </div>
        <pre v-else class="scroll">{{ output.slice(0, 12000) }}</pre>
        <small v-if="mode !== 'proof' && output.length > 12000"
          >仅展示前 12,000 字符，下载包含全部字幕。</small
        >
      </template>
    </div>
  </div>
</template>
<style scoped>
.tb .cue {
  display: block;
  text-align: left;
  width: 100%;
  margin: 6px 0;
}
.tb .cue[aria-pressed='true'] {
  background: var(--tint);
}
.tb pre {
  white-space: pre-wrap;
  color: inherit;
  background: none;
}
</style>
