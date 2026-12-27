<script setup lang="ts">
import {LayoutGrid, Image, Layers2, Scissors, Subtitles} from 'lucide-vue-next'

const tools = [
  {id:'split', name:'视频分割', icon:Scissors},
  {id:'frames', name:'定时抽帧', icon:Image},
  {id:'captions', name:'字幕工作台', icon:Subtitles},
  {id:'jobs', name:'任务中心', icon:Layers2},
] as const
type Workspace = typeof tools[number]['id']
defineProps<{current:Workspace; source:Exclude<Workspace,'jobs'>; busy:boolean; activeJobs:number}>()
defineEmits<{navigate:[Workspace];toolbox:[]}>()
</script>
<template>
  <button type="button" class="identity fs-open-tools" aria-label="打开视频工具箱" title="视频工具箱" aria-haspopup="dialog" @click="$emit('toolbox')">
    <div class="mark" aria-hidden="true"><span></span><span></span><span></span></div>
    <div class="brand-lockup"><strong>FrameSlice</strong></div>
    <LayoutGrid :size="16" aria-hidden="true"/>
  </button>
  <nav class="sidebar-nav" aria-label="工具导航">
    <button v-for="tool in tools" :key="tool.id" type="button" class="nav-item"
      :class="{active:current===tool.id}" :aria-current="current===tool.id?'page':undefined"
      :disabled="busy && tool.id!=='jobs' && tool.id!==source" @click="$emit('navigate',tool.id)">
      <component :is="tool.icon" :size="18" :stroke-width="1.8"/>
      <span>{{tool.name}}</span>
      <small v-if="tool.id==='jobs' && activeJobs" aria-hidden="true" class="fs-running-count">{{activeJobs}}</small>
    </button>
  </nav>
</template>
