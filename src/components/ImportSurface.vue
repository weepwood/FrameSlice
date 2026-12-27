<script setup lang="ts">
import {Check, FolderOpen} from 'lucide-vue-next'
import type {FrameStrategy} from '../lib/frames'
const props=defineProps<{frames:boolean;dragging:boolean;disabled:boolean}>()
defineEmits<{select:[];dragover:[DragEvent];dragleave:[DragEvent];drop:[DragEvent]}>()
const strategy=defineModel<'size'|'duration'>('strategy',{required:true})
const size=defineModel<number>('size',{required:true})
const unit=defineModel<'GB'|'GiB'>('unit',{required:true})
const minutes=defineModel<number>('minutes',{required:true})
const interval=defineModel<number>('interval',{required:true})
const frameStrategy=defineModel<FrameStrategy>('frameStrategy',{required:true})

const splitOptions=[
  {kind:'size',value:2,label:'每份 2 GB'},
  {kind:'size',value:4,label:'每份 4 GB'},
  {kind:'duration',value:10,label:'每段 10 分钟'},
] as const
const frameOptions=[1,10,30].map(value=>({kind:'interval' as const,value,label:'每 '+value+' 秒'}))
type Choice=typeof splitOptions[number] | typeof frameOptions[number]
function selected({kind,value}:Choice){
  if(kind==='interval')return frameStrategy.value==='interval' && interval.value===value
  if(kind==='size')return strategy.value==='size' && size.value===value && unit.value==='GB'
  return strategy.value==='duration' && minutes.value===value
}
function apply({kind,value}:Choice){
  if(props.disabled)return
  if(kind==='interval'){
    frameStrategy.value='interval'
    interval.value=value
  }else{
    strategy.value=kind
    if(kind==='size'){size.value=value;unit.value='GB'}
    else minutes.value=value
  }
}
</script>
<template>
  <section class="drop-zone" :class="{dragging}" tabindex="0" role="button" aria-label="选择视频文件"
    @click="$emit('select')" @keydown.enter.prevent="$emit('select')" @keydown.space.prevent="$emit('select')"
    @dragover="$emit('dragover',$event)" @dragleave="$emit('dragleave',$event)" @drop.prevent="$emit('drop',$event)">
    <svg class="fs-reel" aria-hidden="true" width="148" height="76" viewBox="0 0 148 76" fill="none">
      <g v-for="i in 3" :key="i" :transform="'translate('+((i-1)*50+2)+' 13)'">
        <rect width="44" height="46" rx="7" fill="currentColor" :opacity="i===2?0.16:0.065"/>
        <rect x=".5" y=".5" width="43" height="45" rx="6.5" stroke="currentColor" opacity=".32"/>
        <path v-if="i===2" d="M17 15 Q17 13 19 14 L32 22 Q33 23 32 24 L19 32 Q17 33 17 31Z" fill="currentColor"/>
        <path v-else d="M7 33L16 22L23 29L28 24L37 33Z" fill="currentColor" opacity=".35"/>
        <circle v-if="i!==2" cx="28" cy="15" r="3" fill="currentColor" opacity=".5"/>
      </g>
      <path d="M4 66H144" stroke="currentColor" stroke-dasharray="1 4" opacity=".6"/>
      <path d="M48 8V70M45 6H51L48 10Z" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
    </svg>
    <strong>{{dragging?'松开以导入视频':'将视频拖到这里'}}</strong>
    <p>MP4 · MOV · MKV · WebM</p>
    <span class="drop-action"><FolderOpen :size="16"/>选择文件</span>
  </section>
  <div class="fs-presets" role="group" :aria-label="frames?'快捷抽帧间隔':'快捷分割设置'">
    <strong>{{frames?'抽帧间隔':'分割预设'}}</strong>
    <button v-for="choice in frames?frameOptions:splitOptions" :key="choice.label" type="button"
      :disabled="disabled" :aria-pressed="selected(choice)" @click="apply(choice)">
      <Check v-if="selected(choice)" :size="14" aria-hidden="true"/>{{choice.label}}
    </button>
  </div>
</template>
