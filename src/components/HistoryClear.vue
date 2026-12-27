<script setup lang="ts">
import {ref} from 'vue'
import {DialogRoot,DialogTrigger,DialogPortal,DialogOverlay,DialogContent,DialogTitle,DialogDescription,DialogClose} from 'reka-ui'

defineProps<{includeCheckpoints?:boolean; disabled?:boolean}>()
const emit=defineEmits<{confirm:[]}>()
const open=ref(false)
</script>
<template>
  <DialogRoot v-model:open="open">
    <DialogTrigger as-child>
      <button type="button" :disabled="disabled" :class="includeCheckpoints?'secondary-button':'fs-job-clear'">
        {{includeCheckpoints?'清除结束记录':'清除已结束记录'}}
      </button>
    </DialogTrigger>
    <DialogPortal>
      <DialogOverlay class="fs-dialog-overlay"/>
      <DialogContent class="fs-dialog-content">
        <DialogTitle>清除已结束的任务记录？</DialogTitle>
        <DialogDescription>
          {{includeCheckpoints?'同时删除仅由这些记录引用的续作检查点，删除后无法从这些检查点续作。':'仅清除历史记录，保留续作检查点。'}}
          进行中的任务和磁盘文件会保留。
        </DialogDescription>
        <div class="fs-dialog-actions">
          <DialogClose class="secondary-button">取消</DialogClose>
          <button class="secondary-button fs-danger" type="button" :disabled="disabled"
            @click="open=false;emit('confirm')">确认清除</button>
        </div>
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
