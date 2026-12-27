<script setup lang="ts">
import {computed, onMounted, ref} from 'vue'
import {Search,X,ShieldCheck,ChevronRight} from 'lucide-vue-next'
import {tools} from '../toolbox/catalog'
import type {ToolChoice} from '../lib/tool-choice'

defineProps<{busy:boolean}>()
const emit=defineEmits<{choose:[choice:ToolChoice];close:[]}>()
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
      <a href="./#/" target="_blank" rel="noopener">在新标签页打开工具箱首页 ↗</a>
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
