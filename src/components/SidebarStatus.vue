<script setup lang="ts">
import {Github,ShieldCheck,Monitor,Sun,Moon} from 'lucide-vue-next'
import WorkbenchChoice from './WorkbenchChoice.vue'

const themes = [
  {value:'system',label:'跟随系统',icon:Monitor},
  {value:'light',label:'浅色',icon:Sun},
  {value:'dark',label:'深色',icon:Moon},
] as const
const theme=defineModel<typeof themes[number]['value']>({required:true})
defineProps<{version:string}>()
</script>
<template>
  <div class="sidebar-bottom fs-sidebar-status" aria-label="外观与应用信息">
    <WorkbenchChoice v-model="theme" label="主题" class="fs-theme" :options="themes"/>
    <div class="fs-sidebar-meta">
      <span class="fs-local-status" role="img" aria-label="本地处理" title="源媒体在本地处理">
        <ShieldCheck :size="15" aria-hidden="true"/>
      </span>
      <a href="https://github.com/weepwood/FrameSlice" target="_blank" rel="noopener noreferrer"
        class="fs-sidebar-github" aria-label="GitHub 仓库" :title="'GitHub 仓库 · v'+version">
        <Github :size="16"/><span class="fs-sidebar-version">v{{version}}</span>
      </a>
    </div>
  </div>
</template>
