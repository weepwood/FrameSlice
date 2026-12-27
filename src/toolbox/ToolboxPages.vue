<script setup lang="ts">
import { computed, ref, shallowRef, onUnmounted, watchEffect } from 'vue'
import {
  Search,
  ChevronRight,
  ArrowLeft,
  ShieldCheck,
  Sun,
  Moon,
  LayoutGrid,
  ListChecks,
  FileVideo,
  X,
  RefreshCw,
  ArrowDown,
} from 'lucide-vue-next'
import {
  direct,
  staged,
  canCapture,
  canListen,
  batches,
  refreshBatches,
  download,
  discard,
} from './downloads'
import { tools } from './catalog'
import {
  media,
  sourceUrl,
  clearMedia,
  video,
  container,
  busy,
  progress,
  message,
  error,
  open,
  reset,
  cancel,
  directory,
  dirty,
  scanError,
} from './session'
import { workspace, type MediaJob } from '../core/workspace'
import { humanBytes, humanTime } from '../lib/format'
import Split from './Split.vue'
import Pictures from './Pictures.vue'
import Tracks from './Tracks.vue'
import Inspect from './Inspect.vue'
import Edit from './Edit.vue'
import Captions from './Captions.vue'
import './pages.css'

const route = () => location.hash.replace(/^#\/?/, '')
const page = ref(route()),
  current = computed(() => tools.find((t) => t[0] === page.value))
const needsFolder = computed(() =>
  ['merge', 'trim', 'audio', 'subtitle', 'split', 'mute', 'remux', 'mux', 'frames', 'smart'].includes(
    page.value,
  ),
)
const capturePage = computed(() => ['sheet', 'smart', 'frames'].includes(page.value))
function restoreDownloads() {
  void refreshBatches().catch(() => {
    error.value = '无法读取浏览器临时空间，请检查网站存储权限。'
  })
}
if (staged) restoreDownloads()
const search = ref(''),
  group = ref('全部'),
  picker = ref<HTMLInputElement>(),
  root = ref<HTMLElement>(),
  query = ref<HTMLInputElement>()
const dark = ref(false)
try {
  dark.value = localStorage.getItem('frameslice.theme') === 'dark'
} catch {}
watchEffect(() => {
  document.documentElement.dataset.fsTheme = dark.value ? 'dark' : 'light'
  document.title =
    (current.value?.[1] ?? (page.value === 'jobs' ? '任务中心' : '视频工具箱')) + ' · FrameSlice'
})
function theme() {
  dark.value = !dark.value
  try {
    localStorage.setItem('frameslice.theme', dark.value ? 'dark' : 'light')
  } catch {}
}
const quick = tools.slice(0, 6)
const list = computed(() =>
  tools.filter(
    (t) =>
      (group.value === '全部' || group.value === t[2]) &&
      [t[1], t[4], t[6], t[0]].join(' ').toLowerCase().includes(search.value.trim().toLowerCase()),
  ),
)
const jobs = shallowRef<MediaJob[]>([])
const release = workspace.subscribe((value) => (jobs.value = [...value]))
const statuses = {
  queued: '排队中',
  running: '处理中',
  completed: '已完成',
  partial: '部分完成',
  failed: '失败',
  canceling: '正在取消',
  canceled: '已取消',
  interrupted: '已中断',
}
const names = {
  inspect: '读取信息',
  analyze: '分析',
  split: '分割',
  frames: '图片',
  'container-scan': '扫描轨道',
  'extract-tracks': '提取轨道',
  remux: '封装 / 拼接',
  transcribe: '语音识别',
  burn: '压制',
  waveform: '波形',
}
function navigate() {
  if (busy.value) {
    history.replaceState(null, '', '#/' + page.value)
    return
  }
  if (current.value && !route()) {
    search.value = ''
    group.value = '全部'
  }
  page.value = route()
  if (page.value === 'jobs') restoreDownloads()
  reset()
  root.value?.scrollTo(0, 0)
}
function leave(e: BeforeUnloadEvent) {
  if (busy.value || dirty.value) {
    e.preventDefault()
    e.returnValue = true
  }
}
function key(e: KeyboardEvent) {
  if (e.key === '/' && query.value && e.target !== query.value) {
    e.preventDefault()
    query.value.focus()
  }
}
window.addEventListener('hashchange', navigate)
window.addEventListener('beforeunload', leave)
window.addEventListener('keydown', key)
onUnmounted(() => {
  release()
  window.removeEventListener('hashchange', navigate)
  window.removeEventListener('beforeunload', leave)
  window.removeEventListener('keydown', key)
})
const textOnly = computed(() => ['proof', 'convert'].includes(page.value))
const tracks = ref<InstanceType<typeof Tracks>>()
const edit = ref<InstanceType<typeof Edit>>(),
  captions = ref<InstanceType<typeof Captions>>()
function receive(files?: FileList | null) {
  if (!files?.length || busy.value) return
  if (page.value === 'mux') {
    const items = Array.from(files)
    const sub = items.find((f) => /\.(srt|vtt)$/i.test(f.name))
    if (sub) {
      if (items.filter((f) => /\.(srt|vtt)$/i.test(f.name)).length > 1) {
        error.value = '一次只能添加一份字幕。'
        return
      }
      tracks.value?.attachFile(sub)
      const videoFile = items.find((f) => f !== sub)
      if (videoFile) return select(videoFile)
      return
    }
  }
  if (page.value === 'merge') return edit.value?.append(Array.from(files))
  if (textOnly.value && /\.(srt|vtt)$/i.test(files[0].name)) return captions.value?.importFile(files[0])
  if (page.value === 'proof') return open(files[0])
  if (textOnly.value) {
    error.value = '请拖入 SRT 或 VTT 字幕'
    return
  }
  return select(files[0])
}
async function select(file?: File) {
  if (!file || busy.value || textOnly.value) return
  if (!current.value) {
    history.pushState(null, '', '#/info')
    navigate()
  }
  await open(file)
}
function clearSearch() {
  group.value = '全部'
  search.value = ''
}
function openFirst() {
  if (list.value.length) location.hash = '/' + list.value[0][0]
}
function switchTo(e: Event) {
  location.hash = '/' + (e.target as HTMLSelectElement).value
}
function pick(e: Event) {
  const el = e.target as HTMLInputElement
  receive(el.files)
  el.value = ''
}
</script>
<template>
  <div ref="root" class="tb" @dragover.prevent @drop.prevent="receive($event.dataTransfer?.files)">
    <div class="bar">
      <div class="wrap row">
        <a class="logo" href="#/"><b>///</b>FrameSlice</a>
        <a class="nav" :class="{ on: page !== 'jobs' }" href="#/"><LayoutGrid />工具箱</a>
        <a class="nav" :class="{ on: page === 'jobs' }" href="#/jobs"><ListChecks />任务中心</a>
        <span class="grow"></span><small class="privacy"><ShieldCheck />本地处理 · 文件不上传</small>
        <a class="advanced" href="?workbench" target="_blank" rel="noopener">专业工作台 ↗</a>
        <button aria-label="切换主题" @click="theme"><Sun v-if="dark" /><Moon v-else /></button>
      </div>
    </div>
    <input ref="picker" hidden type="file" accept="video/*,audio/*,.mkv,.m4v,.mov" @change="pick" />
    <div class="wrap body">
      <template v-if="page === 'jobs'">
        <h1>任务中心</h1>
        <p class="warning" v-if="error">{{ error }}</p>
        <template v-if="staged"
          ><section class="panel" v-for="b in batches" :key="b.id">
            <div class="row">
              <strong class="grow"
                >临时输出 · {{ new Date(Number(b.id.slice(0, 13))).toLocaleString() }}</strong
              ><button @click="discard(b)">清除此组</button>
            </div>
            <div class="scroll">
              <div v-for="n in b.names" :key="n" class="entry row">
                <span class="grow">{{ n }}</span
                ><button @click="download(b, n)">下载文件</button>
              </div>
            </div>
          </section></template
        >
        <p>当前浏览器的处理记录 · 批量任务与断点续作请前往专业工作台</p>
        <div class="panel">
          <p v-if="!jobs.length">还没有任务，<a href="#/">选择工具</a> 开始处理。</p>
          <div class="entry" v-for="j in jobs" :key="j.id">
            <div class="row">
              <strong>{{ names[j.type] }}</strong
              >{{ j.asset.name }}<span class="grow"></span>{{ statuses[j.status] }}
            </div>
            <small
              >{{ new Date(j.createdAt).toLocaleString() }}　{{ j.error?.message || j.label }}　{{
                j.checkpoint?.lastOutput
              }}</small
            >
          </div>
        </div>
      </template>
      <template v-else-if="!current">
        <div class="hero">
          <h1>视频工具箱</h1>
          <p>分割视频、提取音频、生成字幕，在本地轻松完成。</p>
          <div class="row">
            <label class="search"
              ><Search /><input
                v-model="search"
                ref="query"
                type="search"
                aria-label="搜索工具"
                placeholder="搜索工具，如「分割」「提取声音」"
                @keydown.enter="openFirst"
              /><kbd>/</kbd></label
            >
            <button class="primary" @click="picker?.click()">{{ media ? '更换视频' : '选择视频' }}</button>
          </div>
          <a v-if="media" href="#/info">{{ media.name }} · 查看信息</a>
        </div>
        <template v-if="!search"
          ><div class="row">
            <h2 class="grow">常用工具</h2>
            <button
              class="more"
              @click="root?.querySelector('.filters')?.scrollIntoView({ behavior: 'smooth' })"
            >
              查看全部 <ArrowDown />
            </button>
          </div>
          <div class="grid fast">
            <a
              v-for="t in quick"
              :key="t[0]"
              :href="'#/' + t[0]"
              :data-group="t[0] === 'speech' ? '语音' : t[2]"
            >
              <i><component :is="t[3]" /></i>
              <div class="grow">
                <strong>{{ t[1] }}</strong
                ><small>{{ t[4] }}</small>
              </div>
              <ChevronRight />
            </a></div
        ></template>
        <div class="row">
          <h2 class="grow">{{ search ? '搜索结果' : '全部工具' }}</h2>
          <small>{{ list.length }} 个工具</small>
        </div>
        <div class="row filters">
          <button
            v-for="g in ['全部', '视频', '音频', '图片', '字幕', '分析']"
            :key="g"
            :class="{ on: group === g }"
            @click="group = g"
          >
            {{ g }}
          </button>
        </div>
        <div class="grid all">
          <a
            v-for="t in list"
            :key="t[0]"
            :href="'#/' + t[0]"
            :data-group="t[0] === 'speech' ? '语音' : t[2]"
          >
            <i><component :is="t[3]" /></i>
            <div>
              <strong>{{ t[1] }}</strong
              ><small>{{ t[4] }}</small>
            </div>
          </a>
        </div>
        <button v-if="!list.length" @click="clearSearch">未找到工具，清空筛选</button>
      </template>
      <template v-else>
        <div class="row crumb">
          <a href="#/"><ArrowLeft /> 返回工具箱</a><ChevronRight />{{ current[1] }}
        </div>
        <div class="row switch">
          <a v-for="t in quick" :key="t[0]" :href="'#/' + t[0]" :class="{ on: t === current }"
            ><component :is="t[3]" />{{ t[1] }}</a
          >
          <select aria-label="切换工具" :value="page" :disabled="busy" @change="switchTo">
            <option v-for="t in tools" :key="t[0]" :value="t[0]">{{ t[1] }}</option>
          </select>
        </div>
        <div class="row heading" :data-group="page === 'speech' ? '语音' : current[2]">
          <i><component :is="current[3]" /></i>
          <div>
            <h1>{{ current[1] }}</h1>
            <small>{{ current[4] }}</small>
          </div>
          <span class="grow"></span
          ><span class="tag"
            ><ShieldCheck />{{
              ['trim', 'merge'].includes(page) ? '实验功能' : page === 'split' ? '无损分割' : '本地处理'
            }}</span
          >
        </div>
        <div v-if="!textOnly && page !== 'merge'" class="panel row source">
          <video
            v-if="video && sourceUrl"
            :src="sourceUrl"
            muted
            playsinline
            preload="metadata"
            aria-label="视频缩略图"
          />
          <FileVideo v-else />
          <div class="grow">
            <strong>{{ media?.name || '拖入本地媒体文件' }}</strong>
            <small v-if="media"
              >{{ humanBytes(media.size) }} · {{ humanTime(video?.duration || container?.duration || 0) }}
              {{ video ? ' · ' + video.width + ' × ' + video.height + ' · ' + video.videoCodec : '' }}</small
            >
            <small v-else>文件只在本机读取，切换工具时可继续使用</small>
          </div>
          <button :disabled="busy" :class="{ primary: !media }" @click="picker?.click()">
            <RefreshCw v-if="media" />{{ media ? '更换文件' : '选择文件' }}
          </button>
          <button v-if="media" aria-label="移除源文件" :disabled="busy" @click="clearMedia"><X /></button>
        </div>
        <p v-if="!textOnly && page !== 'merge' && scanError && page !== 'speech'" class="warning">
          {{ scanError }}
        </p>
        <div
          v-if="busy || message || error || directory"
          class="panel feedback"
          :class="{ notice: !busy && !error && !directory }"
          role="status"
        >
          <div class="row">
            <span style="margin-right: 8px" class="grow" :class="{ warning: error }">{{
              error || message
            }}</span
            ><strong v-if="busy">{{ Math.round(progress * 100) }}%</strong
            ><button v-if="busy" @click="cancel">取消</button>
          </div>
          <progress v-if="busy" :value="progress" max="1" /><small v-if="directory"
            >输出目录　{{ directory }}</small
          >
        </div>
        <p class="warning" v-if="capturePage && (!canCapture || (video && !video.hasDecodableVideo))">
          此浏览器缺少可用的视频解码或离屏画布能力，无法抽取当前画面。请使用支持该编码的桌面 Chrome 或 Edge。
        </p>
        <p class="warning" v-else-if="!canListen && (page === 'speech' || page === 'audio')">
          当前浏览器缺少音频解码能力，无法试听或转录。
        </p>
        <p v-if="needsFolder && !direct" :class="staged ? 'note' : 'warning'">
          {{
            staged
              ? '输出暂存在浏览器中，占用网站存储。完成后请在任务中心逐个下载并清理。大文件建议使用桌面 Chrome 或 Edge 直接保存。'
              : '浏览器无法写入目录或本地临时文件。文件导出请用桌面 Chrome 或 Edge 并通过 HTTPS 或 localhost 打开。'
          }}
        </p>
        <div v-if="staged && directory && !busy && batches.length" class="panel row">
          <a href="#/jobs">前往任务中心下载与清理 →</a>
        </div>
        <fieldset :disabled="busy" :key="page">
          <Split v-if="page === 'split'" />
          <Pictures v-else-if="page === 'frames' || page === 'sheet' || page === 'smart'" :mode="page" />
          <Inspect v-else-if="page === 'keys' || page === 'info'" :mode="page" />
          <Edit ref="edit" v-else-if="page === 'merge' || page === 'trim'" :mode="page" />
          <Captions
            ref="captions"
            v-else-if="page === 'speech' || page === 'proof' || page === 'convert'"
            :mode="page"
          />
          <Tracks ref="tracks" v-else :mode="current[0]" />
        </fieldset>
      </template>
      <div class="foot">
        FrameSlice　·　仅在本地读取视频　·　<a href="?workbench" target="_blank" rel="noopener"
          >专业工作台 ↗</a
        >
      </div>
    </div>
  </div>
</template>
