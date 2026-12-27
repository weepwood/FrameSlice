<script setup lang="ts">
import { direct, writable } from './downloads'
import { computed, ref, watch, shallowRef } from 'vue'
import { chooseFolder } from '../lib/storage'
import { readAccess } from '../lib/export-check'
import { friendlyError } from '../lib/format'
import { media, video, run, folder, reset, error } from './session'
import { runWorkerJob } from '../lib/worker-client'
import type { SplitPlanEntry, SplitResult } from '../lib/split'
import { makeNamer, splitPattern, uniqueNames } from '../lib/output-names'
import { humanBytes, humanTime, isValidSplitSize, minSplitSize, sizeToBytes } from '../lib/format'
const mode = ref('size'),
  size = ref(2),
  seconds = ref(60),
  unit = ref<'GB' | 'GiB'>('GB'),
  deep = ref(true)
const naming = ref(splitPattern),
  plan = ref<SplitPlanEntry[]>([]),
  saved = ref<SplitResult[]>([]),
  allow = ref(false)
const valid = computed(() =>
  mode.value === 'size'
    ? isValidSplitSize(size.value, unit.value) && Number.isSafeInteger(sizeToBytes(size.value, unit.value))
    : Number.isFinite(seconds.value) && seconds.value > 0,
)
const filenames = computed(() => {
  if (!plan.value.length || !media.value) return []
  const name = makeNamer(media.value.name, naming.value, 'mp4')
  return plan.value.map((part, i) => name(part.start, i))
})
const preroll = computed(() => plan.value[0]?.excludedPreroll?.packets)
watch([media, mode, size, unit, seconds, naming], () => {
  plan.value = []
  saved.value = []
  allow.value = false
  reset()
})
const destination = shallowRef<FileSystemDirectoryHandle>()
async function pickFolder() {
  try {
    const next = await chooseFolder()
    if ((await readAccess(next)) === 'denied') throw Error('没有写入权限，请选择其他目录。')
    destination.value = next
    reset()
  } catch (e) {
    if (!(e instanceof Error && e.name === 'AbortError')) error.value = friendlyError(e)
  }
}
watch(media, () => (destination.value = undefined))
function start(preview: boolean) {
  if (preview) {
    plan.value = []
    allow.value = false
  }
  return run(preview ? 'analyze' : 'split', async (file, signal, ctx) => {
    let pending: SplitPlanEntry[] = []
    const name = makeNamer(file.name, naming.value, 'mp4')
    if (!preview && destination.value && (await readAccess(destination.value)) === 'denied') {
      destination.value = undefined
      throw Error('目录写入权限已失效，请重新选择。')
    }
    const target = preview ? null : await folder(signal, 'split', destination.value)
    saved.value = []
    const result = await runWorkerJob(
      {
        mode: 'split',
        file,
        folder: target,
        naming: naming.value,
        planOnly: preview,
        verificationLevel: deep.value ? 'deep' : 'quick',
        maxBytes: mode.value === 'size' ? sizeToBytes(size.value, unit.value) : Number.MAX_SAFE_INTEGER,
        maxSeconds: mode.value === 'size' ? undefined : seconds.value,
      },
      signal,
      {
        onProgress: ctx.progress,
        onPreview() {},
        onPlan(parts) {
          if (preview) pending = parts
        },
        onSegment(part) {
          ctx.checkpoint(part.filename)
          saved.value.push(part)
        },
      },
    )
    if (preview) {
      uniqueNames(pending.map((s, i) => name(s.start, i)))
      plan.value = pending
      return '已检查切点及文件名，共 ' + plan.value.length + ' 份'
    }
    return '已导出并校验 ' + result.count + ' 份'
  })
}
</script>
<template>
  <div class="cols">
    <div class="panel">
      <h3>分割设置</h3>
      <div class="segmented">
        <button :aria-pressed="mode === 'size'" @click="mode = 'size'">按文件大小</button
        ><button :aria-pressed="mode === 'time'" @click="mode = 'time'">按目标时长</button>
      </div>
      <label v-if="mode === 'size'"
        >每份上限
        <div class="row">
          <input v-model.number="size" type="number" :min="minSplitSize(unit)" step="any" /><select
            v-model="unit"
          >
            <option>GB</option>
            <option>GiB</option>
          </select>
        </div></label
      >
      <label v-else
        >目标时长（秒）<input v-model.number="seconds" type="number" min="0.1" step="0.1"
      /></label>
      <div class="row presets">
        <button
          v-for="n in mode === 'size' ? [0.5, 1, 2, 4] : [15, 30, 60, 300]"
          :key="n"
          :aria-pressed="n === (mode === 'size' ? size : seconds)"
          @click="mode === 'size' ? (size = n) : (seconds = n)"
        >
          {{ n }} {{ mode === 'size' ? unit : '秒' }}
        </button>
      </div>
      <details>
        <summary>高级设置 · 命名与校验</summary>
        <label
          >文件名模板<input v-model="naming" maxlength="128" /><small v-pre
            >{name} 原名　{001} 序号　{time} 起点</small
          ></label
        >
        <label class="check"><input type="checkbox" v-model="deep" />逐包深度校验</label>
      </details>
      <div class="stat" v-if="direct">
        保存位置<strong>{{ destination?.name || '导出时选择' }}</strong
        ><button @click="pickFolder">{{ destination ? '更换目录' : '选择目录' }}</button>
      </div>
      <p>MP4 / MOV / M4V · 单视频、至多一条音轨。切点对齐安全关键帧，实际时长可能有偏差。</p>
      <p v-if="!valid" class="warning">大小至少 32 MiB，时长须大于零。</p>
      <button class="wide" :disabled="!video || !valid" @click="start(true)">预览分割计划</button>
    </div>
    <div class="panel">
      <h3>分割预览 · {{ plan.length }} 份</h3>
      <p v-if="plan.length === 1" class="note">当前设置只生成一份文件。如需分成多份，请减小目标值。</p>
      <p v-if="!plan.length">预览后可核对文件名、时间范围和预计大小。每次保存都会新建独立目录。</p>
      <template v-if="plan.length">
        <div class="row">
          <strong class="grow">预计总大小</strong
          >{{ humanBytes(plan.reduce((n, p) => n + p.estimatedBytes, 0)) }}
        </div>
        <div class="strip" v-if="plan.length <= 100">
          <span v-for="(s, i) in plan" :key="i" :style="{ flex: s.end - s.start }" />
        </div>
      </template>
      <div class="scroll">
        <div class="entry" v-for="(s, i) in plan" :key="i">
          <strong>{{ filenames[i] }}</strong>
          <small
            >{{ humanTime(s.start) }} – {{ humanTime(s.end) }} ·
            {{
              saved[i] ? '已校验 ' + humanBytes(saved[i].size) : '约 ' + humanBytes(s.estimatedBytes)
            }}</small
          >
        </div>
      </div>
      <p class="note" v-if="plan.length">
        文件名检查通过 · {{ deep ? '深度校验' : '快速校验' }} · 保存至新目录
      </p>
      <label v-if="preroll" class="check warning"
        ><input type="checkbox" v-model="allow" />同意排除起点前的 {{ preroll }} 个 AAC 预滚包</label
      >
      <div class="row actions">
        <button
          class="primary wide"
          :disabled="!writable || !plan.length || (!!preroll && !allow)"
          @click="start(false)"
        >
          {{ destination || !direct ? '开始分割' : '选择目录并分割' }}
        </button>
      </div>
    </div>
  </div>
</template>
