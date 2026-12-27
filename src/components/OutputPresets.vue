<script setup lang="ts">
import {computed, nextTick, onMounted, onUnmounted, ref, watch} from 'vue'
import {DialogRoot,DialogPortal,DialogOverlay,DialogContent,DialogTitle,DialogDescription,DialogTrigger,DialogClose} from 'reka-ui'
import {Bookmark, Check, Pencil, Trash2, Undo2, X} from 'lucide-vue-next'
import {changePreset,describeSettings,normalizeSettings,presetPrefix,readPresets,
  type Preset,type OutputSettings,type Change} from '../lib/output-presets'

const props=defineProps<{settings:OutputSettings;locked:string;resumeEnabled:boolean}>()
const emit=defineEmits<{apply:[OutputSettings]}>()
const open=ref(false), busy=ref(false), name=ref(''), error=ref(''), notice=ref('')
const field=ref<HTMLInputElement>()
const rows=ref<Preset[]>([]), skipped=ref(0)
const editing=ref<Preset>(), removing=ref<Preset>()
const undo=ref<{before:OutputSettings;after:OutputSettings;name:string}>()
const current=computed(()=>normalizeSettings(props.settings))
const matches=(a:OutputSettings,b:OutputSettings|null)=>JSON.stringify(a)===JSON.stringify(b)
const canUndo=computed(()=>undo.value && !incompatible(undo.value.before) && matches(undo.value.after,current.value) && !props.locked)
const visible=computed(()=>rows.value.filter(p=>p.settings.mode===props.settings.mode))
const storageError='浏览器无法读写预设，请检查站点存储权限或可用空间。'
function refresh(){
  try{
    const snapshot=readPresets(localStorage)
    rows.value=snapshot.items
    skipped.value=snapshot.skipped
    return true
  }catch{error.value=storageError;return false}
}
function reset(){
  editing.value=removing.value=undefined
  name.value=error.value=notice.value=''
}
function onStorage(e:StorageEvent){
  if(open.value && (!e.key || e.key.startsWith(presetPrefix)))refresh()
}
onMounted(()=>window.addEventListener('storage',onStorage))
onUnmounted(()=>window.removeEventListener('storage',onStorage))
watch(open,value=>{reset();if(value)refresh()})
watch(()=>props.settings,()=>{if(!canUndo.value)undo.value=undefined})
function rename(item:Preset){
  reset()
  editing.value=item
  name.value=item.name
  nextTick(()=>field.value?.select())
}
async function save(change:Change){
  if(busy.value||props.locked)return
  busy.value=true
  error.value=notice.value=''
  try{
    const write=()=>changePreset(localStorage,change)
    if(navigator.locks)await navigator.locks.request(presetPrefix,write)
    else write()
    reset()
    if(refresh())notice.value=change.type==='create'?'已保存当前设置':change.type==='delete'?'已删除预设':'已重命名'
  }catch(e){
    refresh()
    error.value=e instanceof Error && !(e instanceof DOMException)?e.message:storageError
  }finally{busy.value=false}
}
function submit(){
  if(editing.value)void save({type:'rename',item:editing.value,name:name.value})
  else if(current.value)void save({type:'create',settings:current.value,name:name.value})
}
function incompatible(p:OutputSettings){
  return props.resumeEnabled && p.mode==='frames' && (p.strategy!=='interval'||p.deduplicate)
}
function apply(p:Preset){
  if(props.locked||busy.value||incompatible(p.settings)||!refresh())return
  const latest=visible.value.find(row=>row.id===p.id)
  if(!latest||!matches(latest.settings,p.settings)){error.value='预设已变化，请重新选择。';return}
  undo.value=current.value?{before:current.value,after:p.settings,name:p.name}:undefined
  emit('apply',p.settings)
  open.value=false
}
function revert(){
  if(!canUndo.value||!undo.value)return
  emit('apply',undo.value.before)
  undo.value=undefined
}
</script>
<template>
  <div class="fs-preset-tools">
    <button v-if="canUndo" type="button" class="fs-tool-button" :title="'撤销应用 '+undo?.name" @click="revert">
      <Undo2 :size="14"/>撤销
    </button>
    <DialogRoot v-model:open="open">
      <DialogTrigger class="fs-tool-button" aria-label="管理输出预设" :title="locked||'保存或应用输出预设'">
        <Bookmark :size="14"/>预设
      </DialogTrigger>
      <DialogPortal>
        <DialogOverlay class="fs-dialog-overlay"/>
        <DialogContent class="fs-dialog-content fs-preset-dialog">
          <header>
            <DialogTitle>{{settings.mode==='split'?'分割':'抽帧'}}预设</DialogTitle>
            <DialogClose class="preset-icon" aria-label="关闭预设"><X :size="17"/></DialogClose>
          </header>
          <DialogDescription>仅保存在此浏览器中。应用时保留当前文件、时间范围和保存位置。</DialogDescription>
          <div class="preset-current">
            <strong>当前设置</strong>
            <span>{{current?describeSettings(current):'请检查输出参数'}}</span>
          </div>
          <form @submit.prevent="submit">
            <input ref="field" v-model="name" aria-label="预设名称" maxlength="32" autocomplete="off"
              :disabled="busy||!!locked" :placeholder="editing?'新的预设名称':'为当前设置命名'"/>
            <button type="submit" class="preset-save" :disabled="busy||!!locked||!name.trim()||(!editing&&!current)">
              {{editing?'确认改名':'保存'}}
            </button>
            <button v-if="editing" type="button" :disabled="busy" @click="reset">取消</button>
          </form>
          <p v-if="locked||error" role="alert">{{locked||error}}</p>
          <p v-if="notice" role="status">{{notice}}</p>
          <p v-if="skipped">已跳过 {{skipped}} 条损坏或版本不兼容的记录。</p>
          <ul v-if="visible.length" aria-label="已保存的预设">
            <li v-for="item in visible" :key="item.id">
              <template v-if="removing?.id===item.id">
                <strong>删除「{{item.name}}」？</strong>
                <button type="button" :disabled="busy" @click="reset">取消</button>
                <button type="button" class="remove" :disabled="busy||!!locked" @click="save({type:'delete',item:removing})">确认删除</button>
              </template>
              <template v-else>
                <button type="button" class="preset-apply" :aria-label="'应用预设 '+item.name"
                  :disabled="busy||!!locked||incompatible(item.settings)||matches(item.settings,current)" @click="apply(item)">
                  <strong>{{item.name}} <Check v-if="matches(item.settings,current)" :size="14" aria-label="与当前设置一致"/><span v-else-if="!incompatible(item.settings)&&!locked" class="preset-use">应用</span></strong>
                  <span>{{describeSettings(item.settings)}}</span>
                  <span v-if="incompatible(item.settings)">需先关闭断点续作</span>
                </button>
                <button type="button" class="preset-icon" :disabled="busy||!!locked" :aria-label="'重命名 '+item.name" title="重命名" @click="rename(item)"><Pencil :size="15"/></button>
                <button type="button" class="preset-icon remove" :disabled="busy||!!locked" :aria-label="'删除 '+item.name" title="删除" @click="reset();removing=item"><Trash2 :size="15"/></button>
              </template>
            </li>
          </ul>
          <p v-else-if="!error">保存后，可在这里一键应用。</p>
        </DialogContent>
      </DialogPortal>
    </DialogRoot>
    <span class="visually-hidden" role="status">{{canUndo?'已应用 '+undo?.name:''}}</span>
  </div>
</template>
<style scoped>
.fs-preset-tools,.fs-preset-dialog :is(header,form,li){display:flex;align-items:center;gap:6px}
.fs-preset-tools{margin-left:auto}
.fs-preset-dialog{width:min(450px,calc(100vw - 28px));max-height:85dvh;overflow:auto;padding:20px;border-radius:14px;color:var(--fs-text);font:13px/1.6 var(--fs-font)}
.fs-preset-dialog header{justify-content:space-between}
.fs-preset-dialog header :first-child{margin:0;font-size:16px}
.fs-preset-dialog :is(p,span){color:var(--fs-muted);font-size:12px;margin:6px 0}
.preset-current{display:grid;gap:2px;margin:16px 0 10px;background:var(--fs-bg);padding:10px 12px;border-radius:9px}
.fs-preset-dialog span{margin:0}
.fs-preset-dialog input{flex:1;min-width:0;border:1px solid var(--fs-border);background:var(--fs-input);color:var(--fs-text);min-height:38px;border-radius:8px;padding:6px 10px;font:inherit}
.fs-preset-dialog button{background:transparent;border:none;color:inherit;padding:6px 10px;min-height:36px;cursor:pointer;border-radius:8px;font:inherit}
.fs-preset-dialog .preset-save{background:var(--fs-brand-fill);color:var(--fs-on-accent);padding-inline:16px}
.fs-preset-dialog .preset-icon{display:grid;place-items:center;width:36px;padding:0;color:var(--fs-muted)}
.fs-preset-dialog button:hover:not(:disabled,.preset-save){background:var(--fs-hover)}
.fs-preset-dialog button:active:not(:disabled){filter:brightness(.9)}
.fs-preset-dialog :is(button,input):focus-visible{outline:2px solid var(--fs-focus);outline-offset:1px}
.fs-preset-dialog button:disabled{cursor:default;opacity:.6}
.fs-preset-dialog [role=alert],.fs-preset-dialog .remove:hover,.fs-preset-dialog button.remove:not(.preset-icon){color:var(--fs-danger)}
.fs-preset-dialog ul{padding:0;list-style:none;margin:14px 0 0}
.fs-preset-dialog li{border-top:1px solid var(--fs-border);padding:6px 0}
.fs-preset-dialog li>strong,.fs-preset-dialog .preset-apply{flex:1;min-width:0;overflow-wrap:anywhere;text-align:left}
.fs-preset-dialog .preset-apply{display:grid;padding:6px 8px;gap:3px}
.fs-preset-dialog .preset-use{margin-left:8px;color:var(--fs-accent);font-weight:500}
.preset-apply svg{color:var(--fs-success);vertical-align:middle}
@media(max-width:480px){.fs-preset-dialog{padding:14px}.fs-preset-dialog button{min-height:40px}.fs-preset-dialog input{font-size:16px}}
</style>
