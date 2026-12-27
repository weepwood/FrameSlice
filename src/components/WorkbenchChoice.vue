<script setup lang="ts" generic="T extends string">
import {useId, type Component} from 'vue'

const name = useId()
const selected = defineModel<T>({required:true})
defineProps<{
  label:string
  options:readonly {value:T;label:string;icon?:Component}[]
  disabled?:boolean
}>()
</script>
<template>
  <div class="fs-choice" role="radiogroup" :aria-label="label">
    <label v-for="option in options" :key="option.value" :title="option.icon ? option.label : undefined">
      <input v-model="selected" type="radio" :name="name" :value="option.value"
        :disabled="disabled" :aria-label="option.label"/>
      <span>
        <component v-if="option.icon" :is="option.icon" :size="16" :stroke-width="1.8" aria-hidden="true"/>
        <template v-else>{{option.label}}</template>
      </span>
    </label>
  </div>
</template>
<style>
.fs-choice {
  display:inline-flex;align-items:stretch;padding:3px;gap:2px;
  background:var(--fs-bg);color:var(--fs-muted);border-radius:10px;
  font-size:12px;line-height:1.3;max-width:100%;vertical-align:middle;
}
.fs-choice label {display:flex;position:relative;flex:1;min-width:0;margin:0}
.fs-choice input[type=radio] {
  position:absolute;inset:0;opacity:0;width:100%;height:100%;margin:0;
  cursor:pointer;z-index:1;touch-action:manipulation;
}
.fs-choice label>span {
  display:flex;flex:1;align-items:center;justify-content:center;min-height:30px;
  border-radius:7px;padding:4px 8px;white-space:nowrap;color:var(--fs-muted);
  transition:background-color .13s,color .13s,box-shadow .13s;
}
.fs-choice input:checked+span {
  color:var(--fs-accent);background:var(--fs-surface);font-weight:600;
  box-shadow:0 1px 3px #0002,0 0 0 1px var(--fs-border);
}
.fs-choice input:focus-visible+span {outline:2px solid var(--fs-focus);outline-offset:1px}
.fs-choice input:disabled {cursor:not-allowed}
.fs-choice input:disabled+span {opacity:.6}
@media(hover:hover) {
  .fs-choice input:hover:not(:disabled,:checked)+span {background:var(--fs-hover);color:var(--fs-text)}
}
.fs-choice input:active:not(:disabled)+span {background:var(--fs-selected)}
@media(max-width:800px),(pointer:coarse) {
  .fs-choice label>span {min-height:38px}
}
@media(prefers-reduced-motion:reduce) {
  .fs-choice label>span {transition:none}
}
@media(forced-colors:active) {
  .fs-choice input:checked+span {outline:1px solid Highlight}
  .fs-choice input:focus-visible+span {outline:2px dashed Highlight}
}
</style>
