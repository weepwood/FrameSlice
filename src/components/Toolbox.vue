<script setup lang="ts">
import {computed, onMounted, ref} from 'vue'
import {
  Scissors, AudioLines, Images, Captions, Mic, FileSearch, Combine, ScanLine,
  PackageOpen, VolumeX, LayoutGrid, ScanEye, Languages, ListVideo, TextCursorInput,
  ChartSpline, Search, X, ShieldCheck, ChevronRight
} from 'lucide-vue-next'
import type {ToolChoice} from '../lib/tool-choice'

defineProps<{busy:boolean}>()
const emit=defineEmits<{choose:[choice:ToolChoice];close:[]}>()
const tools=[
  ['split','视频分割','视频',Scissors,'按大小或时长无损拆分视频','选择每份大小或时长，再预览分割计划。','拆分 切割 2GB'],
  ['audio','提取音频','音频',AudioLines,'从视频中单独保存音轨','在轨道列表选择所需音轨，确认后提取。','声音 提取声音 音轨'],
  ['frames','视频抽帧','图片',Images,'按间隔提取高清画面','设置时间范围与截图间隔，可先生成预览。','截图 视频转图片 定时'],
  ['subtitle','提取字幕','字幕',Captions,'导出内嵌的文字字幕','仅支持可识别的文字轨道，请在列表核对所选字幕。','字幕轨'],
  ['speech','语音转字幕','字幕',Mic,'识别语音并生成字幕','在字幕工作台打开媒体，选择转录。首次使用需下载模型。','转录 视频转文字'],
  ['info','视频信息','分析',FileSearch,'查看编码、分辨率和轨道','选择视频后在源文件和检查器中查看媒体信息。','检测 媒体参数'],
  ['merge','视频合并','视频',Combine,'按顺序拼接兼容视频','实验功能。选择编码配置一致的视频，确认顺序与音轨限制。','拼接'],
  ['trim','截取片段','视频',ScanLine,'保留指定时间范围','实验功能。先扫描关键帧，再选择可无损截取的区间。','裁剪'],
  ['remux','转换封装','视频',PackageOpen,'更换容器并保留编码','核对要保留的轨道，再选择 MKV 或 MP4。','格式 MP4 MKV'],
  ['mute','移除音轨','音频',VolumeX,'将视频保存为静音版本','仅保留视频轨。请在写入前核对音轨、字幕和附件。','静音'],
  ['sheet','分镜拼图','图片',LayoutGrid,'生成带时间戳的预览图','先抽取画面，再从结果生成分镜拼图，最多使用 12 张预览。','联系表'],
  ['smart','智能选帧','图片',ScanEye,'筛选清晰帧或场景变化','选择清晰度或场景变化策略。智能抽帧暂不支持续作。','筛选 去重'],
  ['convert','字幕转换','字幕',Languages,'转换 SRT 和 VTT 文件','导入字幕后在导出面板选择目标格式，注意保存原有草稿。','格式'],
  ['mux','封装字幕','字幕',ListVideo,'为 MKV 添加软字幕','选择 MKV 封装，添加 SRT 或 VTT 字幕并检查轨道。','内嵌'],
  ['proof','字幕校对','字幕',TextCursorInput,'调整字幕文本与时间','在字幕工作台导入字幕，逐条检查时间码和正文。','编辑'],
  ['keys','关键帧分析','分析',ChartSpline,'查看切割边界和码率','选择视频后点击「分析视频」，扫描不会自动启动。','GOP 体检'],
] as const
const query=ref(''),category=ref('全部')
const dialog=ref<HTMLDialogElement>()
const shown=computed(()=>tools.filter(([,name,group,,desc,,aliases])=>
  (category.value==='全部'||category.value===group)&&
  [name,desc,aliases].join(' ').toLowerCase().includes(query.value.trim().toLowerCase())))
function choose(t:typeof tools[number]){
  emit('choose',{id:t[0],title:t[1],hint:t[5]})
}
onMounted(()=>dialog.value?.showModal())
</script>
<template>
  <dialog ref="dialog" aria-labelledby="tools-title" @cancel.prevent="emit('close')" @click.self="emit('close')">
    <article>
      <header><span><ShieldCheck :size="17"/>本地处理 · 文件不上传</span><button aria-label="关闭工具箱" @click="emit('close')"><X :size="20"/></button></header>
      <h1 id="tools-title">视频工具箱</h1>
      <label><Search :size="19"/><input autofocus v-model="query" type="search" aria-label="搜索工具" placeholder="搜索工具，如分割、提取声音、字幕" @keydown.enter="shown.length===1 && !busy && choose(shown[0])"/></label>
      <div class="filters"><button v-for="group in ['全部','视频','音频','图片','字幕','分析']" :key="group" :aria-pressed="category===group" @click="category=group">{{group}}</button></div>
      <p v-if="busy" role="status">当前任务正在处理，完成后可切换工具。</p>
      <p v-if="!shown.length" role="status">没有匹配的工具。<button @click="query='';category='全部'">清空筛选</button></p>
      <div class="catalog">
        <button v-for="t in shown" :key="t[0]" :disabled="busy" :data-tool="t[0]" :data-group="t[2]" @click="choose(t)">
          <span class="glyph"><component :is="t[3]" :size="22"/></span>
          <span class="copy"><strong>{{t[1]}}</strong><small>{{t[4]}}</small></span>
          <ChevronRight :size="15"/>
        </button>
      </div>
    </article>
  </dialog>
</template>
<style scoped>
dialog{position:fixed;inset:0;width:min(1050px,94vw);max-width:none;max-height:90dvh;margin:auto;padding:0;border:1px solid var(--fs-border);border-radius:var(--fs-panel-radius);font-family:var(--fs-font);background:var(--fs-bg);color:var(--fs-text);overscroll-behavior:contain}
dialog::backdrop{background:rgb(12 21 43 / 45%)}
article{padding:22px 30px 30px;background:linear-gradient(var(--fs-selected),transparent 240px)}
header,header span,label,button,.filters{display:flex;align-items:center;gap:8px}
header{justify-content:space-between;color:var(--fs-muted);font-size:13px}
header svg{color:var(--fs-accent)}
h1{font-size:26px;margin:8px 0 16px}
button,label{background:var(--fs-surface);border:1px solid var(--fs-border);padding:9px;border-radius:var(--fs-radius);color:inherit;font:inherit}
button{cursor:pointer}button:hover:not(:disabled),button[aria-pressed=true]{color:var(--fs-accent);border-color:var(--fs-accent)}
button:disabled{opacity:.55;cursor:default}
label{max-width:560px;padding:12px}
input{color:var(--fs-text);background:transparent;min-width:0;border:none;outline:none;flex:1;font:inherit}
label:focus-within,button:focus-visible{outline:2px solid var(--fs-focus);outline-offset:2px}
.filters{flex-wrap:wrap;margin:20px 0 14px}.filters button{font-size:14px;padding:6px 14px}
.catalog{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px}
.catalog button{text-align:left;padding:16px;gap:12px;box-shadow:var(--fs-panel-shadow)}
.copy{flex:1}.copy strong{font-size:15px}.copy small{display:block;color:var(--fs-muted);font-size:12px;margin-top:4px}
.glyph{display:grid;place-items:center;width:40px;height:40px;color:var(--fs-accent);background:var(--fs-selected);border-radius:var(--fs-radius)}
[data-group="图片"] .glyph{color:var(--fs-success);background:color-mix(in srgb,var(--fs-success) 12%,var(--fs-surface))}
[data-group="字幕"] .glyph{color:var(--fs-warning);background:color-mix(in srgb,var(--fs-warning) 12%,var(--fs-surface))}
[data-group="音频"] .glyph{color:var(--fs-wave);background:var(--fs-wave-bg)}
@media(min-width:901px){.catalog button{padding:13px;gap:9px}.catalog button>svg{display:none}}
@media(max-width:900px){.catalog{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media(max-width:610px){article{padding:14px}.catalog{grid-template-columns:1fr;gap:8px}.catalog button{padding:10px}.filters{gap:4px}.filters button{padding:5px 8px;font-size:13px}}
</style>
