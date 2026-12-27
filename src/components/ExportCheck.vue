<script setup lang="ts">
import { ref } from 'vue'
import type { exportCheck, CheckTarget } from '../lib/export-check'
import { humanBytes } from '../lib/format'

defineProps<{report:ReturnType<typeof exportCheck>;sample:number;folder:string;frames:number|null;busy:string;reauth:boolean}>()
defineEmits<{jump:[target:CheckTarget];authorize:[]}>()
const average=ref<number|null>(null)
const labels:Record<CheckTarget,string>={
  source:'查看源视频',folder:'保存位置',split:'分割参数',range:'时间范围',interval:'抽帧间隔',
  width:'分辨率',resume:'续作设置',naming:'修改模板',strategy:'抽帧策略',plan:'重新规划',
}
</script>

<template>
  <section id="export-check" tabindex="-1" aria-label="导出前检查">
    <header aria-live="polite">
      <strong>导出前检查</strong>
      <span :class="{'fs-analysis-warning':report.issues.length}">{{busy || (report.issues.length ? report.issues.length+' 项需处理' : '未发现阻塞项')}}</span>
    </header>
    <div v-for="issue in report.issues" :key="issue.message" class="fs-capability-notice">
      <span>{{issue.message}}</span>
      <button type="button" class="fs-tool-button" @click="$emit('jump',issue.target)">{{labels[issue.target]}}</button>
    </div>
    <dl>
      <div><dt>预计输出</dt><dd>{{report.count}}</dd></div>
      <div><dt>数据量</dt><dd>{{report.size}}</dd></div>
      <div><dt>视频处理</dt><dd>{{report.decoder}}</dd></div>
      <div><dt>保存位置</dt><dd>{{folder ? folder+' · ' : ''}}{{report.permission}}
        <button v-if="reauth" type="button" class="fs-tool-button" :disabled="!!busy" @click="$emit('authorize')">重新授权</button>
      </dd></div>
    </dl>
    <p v-for="note in report.notes" :key="note">{{note}}</p>
    <p v-if="frames && sample">按预览样本平均每张 {{humanBytes(sample)}} 估算，{{frames}} 张约 {{humanBytes(sample*frames)}}。实际大小随画面和筛选结果变化。</p>
    <details v-else-if="frames!==null && frames>0">
      <summary>估算图片总大小</summary>
      <label>平均每张约 <input v-model.number="average" type="number" min="0" step="any" placeholder="KB" aria-label="平均每张大小 KB"/> KB</label>
      <output v-if="average && average>0"> · {{frames}} 张约 {{humanBytes(average*1000*frames)}}</output>
      <p>可参考同设置的预览图片。压缩后大小随画面内容和质量变化。</p>
    </details>
    <p>无法读取目标磁盘剩余空间，站点配额仅适用于浏览器存储。</p>
  </section>
</template>

<style scoped>
#export-check{flex:1;min-width:0;max-width:100%;font-size:13px;color:var(--fs-text);overflow-wrap:anywhere;scroll-margin-block:80px}
header,.fs-capability-notice{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.fs-capability-notice span{flex:1 1 150px}
dl{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,145px),1fr));gap:12px;margin:14px 0}
dd{margin:4px 0 0}
p,dt{font-size:12px;color:var(--fs-muted);line-height:1.6;margin:4px 0}
summary{cursor:pointer;color:var(--fs-accent);margin-block:8px}
input{width:84px;padding:5px;border:1px solid var(--fs-border);border-radius:5px;background:var(--fs-input);color:var(--fs-text)}
</style>
