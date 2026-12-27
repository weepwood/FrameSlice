<script setup lang="ts">
import {playerShortcut} from './player/shortcuts'
import {loadMediaPlayer} from './player/load'
import {restorePlayback,savePlayback} from './player/preferences'
import HistoryClear from './components/HistoryClear.vue'
import WorkbenchChoice from './components/WorkbenchChoice.vue'
import { inspectDirectory, requireVacant, makeNamer, splitPattern, framePattern, frameExtension, uniqueNames, sampleNames } from './lib/output-names'
import OutputPresets from './components/OutputPresets.vue'
import type {OutputSettings} from './lib/output-presets'
import WorkspaceNav from './components/WorkspaceNav.vue'
import ImportSurface from './components/ImportSurface.vue'
import WorkspaceHeader from './components/WorkspaceHeader.vue'
import SidebarStatus from './components/SidebarStatus.vue'
import JobStatus from './components/JobStatus.vue'
import { ChevronDown, ListChecks, FileVideo } from 'lucide-vue-next'
import WorkbenchNumber from "./components/WorkbenchNumber.vue"
import { exportCheck, readAccess, type Access, type CheckTarget } from './lib/export-check'
import { defineAsyncComponent, computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  ArrowDownToLine, ArrowRight, BadgeCheck, Check, CircleHelp, Clock3,
  Subtitles, PackageOpen, Folder, FolderOpen, Image as ImageIcon, Info, Layers2,
  PauseCircle, Play, RotateCcw, Scissors, ShieldCheck, SlidersHorizontal,
  X, AlertTriangle, Film, PanelRight,
} from 'lucide-vue-next'
import { humanBytes, humanTime, plannedFrameCount, friendlyError, baseName, sizeToBytes, minSplitSize } from './lib/format'
import type { VideoInfo } from './lib/media'
import type { FramePreview, FrameSnapshot, FrameFormat, FrameWidth, FrameStrategy } from './lib/frames'
import type { SplitResult, SplitPlanEntry } from './lib/split'
import { chooseFolder, downloadBlob, supportsFolderWrite, saveBlob } from './lib/storage'
import { inspectWithWorker, runWorkerJob, analyzeWithWorker } from './lib/worker-client'
import type { WorkerPayload } from './lib/worker-client'
import type { VerificationLevel } from './lib/verify'
import type { KeyframeStatistics } from './lib/keyframe-stats.mjs'
import { createExportManifest } from './lib/manifest.mjs'
import { createStoryboard } from './lib/storyboard'
import CaptionWorkspace from './components/CaptionWorkspace.vue'
import {readResetResult} from './lib/reset-storage'
const ContainerWorkspace=defineAsyncComponent(()=>import('./components/ContainerWorkspace.vue'))
import MediaTimeline from './components/MediaTimeline.vue'
import {SplitterGroup,SplitterPanel,SplitterResizeHandle,SliderRoot,SliderTrack,SliderRange,SliderThumb,CollapsibleRoot,CollapsibleTrigger,CollapsibleContent} from 'reka-ui'
import MediaResourceLibrary from './components/MediaResourceLibrary.vue'
import WorkbenchCheckbox from './components/WorkbenchCheckbox.vue'
import WorkbenchProgress from './components/WorkbenchProgress.vue'
import WorkbenchSelect from './components/WorkbenchSelect.vue'
import MediaResults from './components/MediaResults.vue'
import {useTimelinePreviews} from './composables/useTimelinePreviews'
import WorkbenchButton from './components/WorkbenchButton.vue'
import {version} from '../package.json'
import JobCenter from './components/JobCenter.vue'
import { workspace } from './core/workspace'
import type { MediaJob, RetryParameters } from './core/workspace'
import { createResumeSession,loadResumeSession,authorizeResumeFolder,forgetResumeSessions } from './core/resume'
import type { ResumeSession } from './core/resume'
import { loadBatch } from './core/batch-journal'
import {nearestKey} from './lib/timeline-index.mjs'
import { sampleFingerprint } from './core/source-identity'

import {toolDestination,type ToolChoice} from './lib/tool-choice'
const Toolbox=defineAsyncComponent(()=>import('./components/Toolbox.vue'))
const toolsOpen=ref(location.hash==='#tools')
const toolChoice=ref<ToolChoice>()
const toolsBlocked=computed(()=>loading.value||analyzing.value||planning.value||choosingFolder.value||containerBusy.value||status.value==='running')
function closeTools(){
  toolsOpen.value=false
  if(location.hash==='#tools')history.replaceState(null,'',location.pathname+location.search)
  nextTick(()=>document.querySelector<HTMLButtonElement>('.fs-open-tools')?.focus())
}
function syncTools(){toolsOpen.value=location.hash==='#tools'}
onMounted(()=>window.addEventListener('hashchange',syncTools))
onBeforeUnmount(()=>window.removeEventListener('hashchange',syncTools))
function chooseTool(choice:ToolChoice){
  if(toolsBlocked.value)return
  const target=toolDestination(choice.id)
  closeTools()
  navigateWorkspace(target==='container'?'split':target)
  if(target==='split'||target==='container')changeVideoTool(target)
  if(target==='frames'&&!resumeSession.value&&!resumeEnabled.value){
    if(choice.id==='smart')frameStrategy.value='sharpest'
    if(choice.id==='frames')frameStrategy.value='interval'
  }
  toolChoice.value=choice.id==='smart'&&(resumeSession.value||resumeEnabled.value)?{...choice,hint:'续作任务已保留当前策略。关闭续作或新建任务后再选择智能抽帧。'}:choice
  nextTick(()=>{
    const selector=choice.id==='keys'?'.fs-analysis':choice.id==='smart'?'#export-strategy':'.fs-workspace-header'
    document.querySelector(selector)?.scrollIntoView({block:'nearest'})
  })
}
const ExportCheck=defineAsyncComponent(()=>import('./components/ExportCheck.vue'))
type Mode = 'split' | 'frames' | 'captions'
type Status = 'idle' | 'running' | 'done' | 'error' | 'canceled'

const startInCaption = window.location.hash === '#captions'
const mode = ref<Mode>(startInCaption ? 'captions' : 'split')
const captionVisited = ref(startInCaption)
const videoTool = ref<'split' | 'container'>('split')
const containerVisited = ref(false)
const containerBusy = ref(false)
const recentJobs = ref<MediaJob[]>([])
const retryTarget=ref<MediaJob|null>(null)
const retryNotice=ref('')
const resumeEnabled=ref(false)
const resumeSession=ref<ResumeSession|null>(null)
const theme=ref<'system'|'light'|'dark'>('system')
try{const saved=localStorage.getItem('frameslice.theme');if(saved==='light'||saved==='dark')theme.value=saved}catch{}
function applyTheme(){document.documentElement.dataset.fsTheme=theme.value;try{localStorage.setItem('frameslice.theme',theme.value)}catch{}}
applyTheme()
const unsubscribeJobs = workspace.subscribe(jobs => { recentJobs.value = jobs })
const jobLabels: Record<string, string> = {inspect:'媒体读取',analyze:'视频体检',split:'无损分割',frames:'定时抽帧','container-scan':'轨道读取','extract-tracks':'轨道提取',remux:'重新封装',waveform:'波形',transcribe:'语音转录',burn:'字幕烧录'}
const jobStates: Record<string,string> = {queued:'等待中',running:'运行中',canceling:'取消中',completed:'已完成',partial:'部分完成',failed:'失败',canceled:'已取消',interrupted:'已中断'}
const subtitleHandoff = ref<{ file: File; subtitle: File } | null>(null)
const file = ref<File | null>(null)
const mediaLibrary=ref<File[]>([])
const leftWidth=ref(232),rightWidth=ref(288),inspectorOpen=ref(true)
try{const p=JSON.parse(localStorage.getItem('frameslice.layout')??'{}');if(Number.isFinite(p.left))leftWidth.value=Math.min(320,Math.max(190,p.left));if(Number.isFinite(p.right))rightWidth.value=Math.min(400,Math.max(240,p.right));if(typeof p.inspector==='boolean')inspectorOpen.value=p.inspector}catch{}
function saveLayout(){try{localStorage.setItem('frameslice.layout',JSON.stringify({left:leftWidth.value,right:rightWidth.value,inspector:inspectorOpen.value}))}catch{}}
const mediaQuery=window.matchMedia('(min-width:1141px)')
const wideLayout=ref(mediaQuery.matches)
function onViewport(e:MediaQueryListEvent){wideLayout.value=e.matches}
onMounted(()=>mediaQuery.addEventListener('change',onViewport))
onBeforeUnmount(()=>mediaQuery.removeEventListener('change',onViewport))
function importMedia(){const input=document.createElement('input');input.type='file';input.multiple=true;input.accept='video/*,.mp4,.mov,.mkv,.webm';input.onchange=()=>{const files=Array.from(input.files??[]).slice(0,50);for(const item of files)if(mediaLibrary.value.length<50)mediaLibrary.value.push(item);if(!file.value&&files[0])void loadFile(files[0])};input.click()}
function removeMedia(item:File){if(file.value===item)clearFile();mediaLibrary.value=mediaLibrary.value.filter(f=>f!==item)}
const info = ref<VideoInfo | null>(null)
const videoUrl = ref('')
const loading = ref(false)
const dragging = ref(false)
const status = ref<Status>('idle')
const progress = ref(0)
const progressLabel = ref('')
const errorText = ref('')
const choosingFolder = ref(false)
const outputFolder = ref<FileSystemDirectoryHandle | null>(null)
const selectedFolderName = ref('')
const lastJobFolder = ref('')
const parts = ref<SplitResult[]>([])
const frames = ref<FramePreview[]>([])
const finishedFrames = ref(0)
const missedFrames=ref<number[]>([])
const splitPlan=ref<SplitPlanEntry[]>([])
const planKey=ref('')
const planning=ref(false)
const planError=ref('')
let planAbort:AbortController|null=null
const jobElapsedMs = ref(0)
const mediaAnalysis = ref<KeyframeStatistics | null>(null)
const analyzing = ref(false)
const analysisProgress = ref(0)
const analysisError = ref('')
const exportReportJson = ref('')
const reportNotice = ref('')
const savedFrameNames = ref<string[]>([])
let storyboardRevision=0
const storyboardBusy = ref(false)
const storyboardError = ref('')
const fileInput = ref<HTMLInputElement | null>(null)
const confirmation = ref(false)
const currentAbort = ref<AbortController | null>(null)

const splitStrategy = ref<'size' | 'duration'>('size')
const manualCuts=ref<number[]>([])
const frameStrategy=ref<FrameStrategy>('interval')
// extractFrames only retries missed timestamps for the plain interval strategy (see lib/frames.ts).
const retriesMissedFrames=computed(()=>frameStrategy.value==='interval'&&!deduplicate.value)
const deduplicate=ref(false)
const candidateCount=ref(3),minSharpness=ref(0),sceneThreshold=ref(.24)
const filteredCount=ref(0)
const resetResult=Boolean(readResetResult())
const showJobs=ref(resetResult),jobsVisited=ref(resetResult)
const pageDescriptor=computed(()=>showJobs.value?{title:'任务中心',description:'查看处理进度、历史记录与批量任务',icon:Layers2}:mode.value==='captions'?{title:'字幕工作台',description:'编辑字幕、语音转录与精确校对',icon:Subtitles}:mode.value==='frames'?{title:'定时抽帧',description:'按时间区间提取和管理视频画面',icon:ImageIcon}:videoTool.value==='container'?{title:'轨道与封装',description:'提取轨道、重新封装与无损剪辑',icon:PackageOpen}:{title:'视频分割',description:'按大小或时长无损分割本地视频',icon:Scissors})
const activeJobs=computed(()=>recentJobs.value.filter(j=>['queued','running','canceling'].includes(j.status)).length)

const settingsTarget=ref<HTMLElement|null>(null)
const actionTarget=ref<HTMLElement|null>(null)
const actionInToolbar=computed(()=>Boolean(actionTarget.value&&wideLayout.value&&!showJobs.value&&mode.value!=='captions'&&!(mode.value==='split'&&videoTool.value==='container')))
const settingsInInspector=computed(()=>Boolean(settingsTarget.value&&wideLayout.value&&inspectorOpen.value&&!showJobs.value&&mode.value!=='captions'&&!(mode.value==='split'&&videoTool.value==='container')))
const previewVideo=ref<HTMLVideoElement|null>(null)
const playerReady=ref(false)
// A finished job is otherwise invisible below the first screen; bring its result into view once.
const statusCard=ref<HTMLElement|null>(null)
watch(status,value=>{
 if(value!=='done'&&value!=='error')return
 void nextTick(()=>{const el=statusCard.value;if(!el)return;const r=el.getBoundingClientRect()
  if(r.top>=0&&r.bottom<=window.innerHeight)return
  el.scrollIntoView({block:'center',behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'})})
})
// Portrait video keeps the height cap and shrinks in width instead of sitting in a 16:9 letterbox.
const playerStyle=computed(()=>{const w=info.value?.width,h=info.value?.height;if(!w||!h||!Number.isFinite(w/h))return undefined;const ratio=w/h;return {'--fs-media-ratio':String(ratio),...(ratio<1?{'--fs-media-width':'calc(clamp(220px,46vh,440px) * var(--fs-media-ratio))'}:{})} as Record<string,string>})
const playerFailed=ref(false)
watch(videoUrl,async url=>{
 if(!url)return
 playerFailed.value=false
 try{await loadMediaPlayer();playerReady.value=true}
 catch{playerFailed.value=true}
},{immediate:true})

watch([mode,showJobs,videoTool,status],()=>{if(showJobs.value||mode.value==='captions'||(mode.value==='split'&&videoTool.value==='container')||status.value==='running')previewVideo.value?.pause()})
const timelineTime=ref(0)
const timeline=useTimelinePreviews(file,info,e=>{errorText.value=friendlyError(e)})
const timelineThumbnails=timeline.thumbnails,timelineLoading=timeline.loading,loadTimeline=timeline.load
function clearTimeline(){timeline.clear();timelineTime.value=0;manualCuts.value=[]}
function seekTimeline(time:number){if(!Number.isFinite(time))return;const next=Math.max(0,Math.min(info.value?.duration??0,time));timelineTime.value=next;const video=previewVideo.value;if(video&&video.readyState>=1&&Math.abs(video.currentTime-next)>.001){try{video.currentTime=next}catch{/* unsupported browser preview; processing remains available */}}}
function moveManualCut(old:number,time:number){const key=nearestKey(mediaAnalysis.value?.safeKeyframeIndex??[],time);if(key===undefined||key<=0||key>=(info.value?.duration??0)||!manualCuts.value.includes(old)||manualCuts.value.some(x=>x===key&&x!==old))return;manualCuts.value=manualCuts.value.map(x=>x===old?key:x).sort((a,b)=>a-b)}
function addManualCut(time:number){const keys=mediaAnalysis.value?.safeKeyframeIndex??[];const key=nearestKey(keys,time);if(key===undefined||key<=0||key>=(info.value?.duration??0)){errorText.value='请选择有效的内部关键帧边界';return}manualCuts.value=[...new Set([...manualCuts.value,key])].sort((a,b)=>a-b);splitStrategy.value='size'}
const splitMinutes = ref(10)
const verificationLevel = ref<VerificationLevel>('quick')
const size = ref(4)
const sizeUnit = ref<'GB' | 'GiB'>('GB')
const interval = ref(30)
const frameStart = ref(0)
const frameEnd = ref(0)
const imageFormat = ref<FrameFormat>('image/jpeg')
const imageWidth = ref<FrameWidth>(1920)
const jpegQuality = ref(0.9)

const outputSettings=computed<OutputSettings>(()=>mode.value==='frames'?{
  mode:'frames', strategy:frameStrategy.value, interval:interval.value, format:imageFormat.value,
  width:imageWidth.value, quality:jpegQuality.value, deduplicate:deduplicate.value,
  candidates:candidateCount.value, sharpness:minSharpness.value, threshold:sceneThreshold.value,
}:{
  mode:'split',strategy:splitStrategy.value,size:size.value,unit:sizeUnit.value,
  minutes:splitMinutes.value,verification:verificationLevel.value,
})
const presetLock=computed(()=>{
  if(status.value==='running'||loading.value||choosingFolder.value||planning.value)return '请等待当前操作结束。'
  if(resumeSession.value)return '当前已关联续作任务，不能变更预设。'
  if(mode.value==='split'&&manualCuts.value.length)return '请先清除手动切点，再使用分割预设。'
  return ''
})
function applyOutputSettings(p:OutputSettings){
  if(presetLock.value||p.mode!==mode.value)return
  if(p.mode==='split'){
    splitStrategy.value=p.strategy
    size.value=p.size
    sizeUnit.value=p.unit
    splitMinutes.value=p.minutes
    verificationLevel.value=p.verification
    planError.value=''
  }else{
    frameStrategy.value=p.strategy
    interval.value=p.interval
    imageFormat.value=p.format
    imageWidth.value=p.width
    jpegQuality.value=p.quality
    deduplicate.value=p.deduplicate
    candidateCount.value=p.candidates
    minSharpness.value=p.sharpness
    sceneThreshold.value=p.threshold
  }
}

const targetBytes = computed(() => sizeToBytes(size.value, sizeUnit.value))
const currentPlanKey=computed(()=>JSON.stringify([file.value?.name,file.value?.size,file.value?.lastModified,splitStrategy.value,targetBytes.value,splitMinutes.value,manualCuts.value]))
const visiblePlan=computed(()=>planKey.value===currentPlanKey.value?splitPlan.value:[])
const estimatedParts = computed(() => {
  if(visiblePlan.value.length)return visiblePlan.value.length
  if(manualCuts.value.length)return manualCuts.value.length+1
  if (!file.value || !info.value) return 0
  if (splitStrategy.value === 'duration') {
    return Number.isFinite(splitMinutes.value) && splitMinutes.value > 0
      ? Math.max(1, Math.ceil(info.value.duration / (splitMinutes.value * 60)))
      : 0
  }
  return Math.max(1, Math.ceil(file.value.size / Math.max(1, targetBytes.value * 0.95)))
})
const estimatedFrames = computed(() => info.value ? plannedFrameCount(info.value.duration, interval.value, frameStart.value, frameEnd.value) : 0)
const fileReadable = computed(() => supportsFolderWrite())
const outputAvailable=computed(()=>fileReadable.value||!!outputFolder.value||!!resumeSession.value)
const canPreviewFrames = computed(() => mode.value==='frames' && !!info.value && fileReadable.value &&
  !outputFolder.value && !resumeSession.value && !resumeEnabled.value && estimatedFrames.value>0 && estimatedFrames.value<=30)
const splitNaming=ref(splitPattern)
const frameNaming=ref(framePattern)
const naming=computed({
  get:()=>mode.value==='split'?splitNaming.value:frameNaming.value,
  set:(value:string)=>{if(mode.value==='split')splitNaming.value=value;else frameNaming.value=value},
})
const defaultNaming=computed(()=>mode.value==='split'?splitPattern:framePattern)
const namePreview=computed(()=>{
  if(!file.value || !info.value) return {names:[],note:'',error:''}
  try {
    const split=mode.value==='split'
    const render=makeNamer(file.value.name,naming.value,split?'mp4':frameExtension(imageFormat.value))
    let note=''
    let names:string[]
    if(split && !visiblePlan.value.length){
      note='首段示例。预览分割计划后可查看实际片段名。'
      names=[render(0,0)]
      if(estimatedParts.value>1 && !/\{(time|0{0,7}1)\}/.test(naming.value))
        throw Error('预计有多个片段，请加入 {001} 或 {time}。')
    }else if(split){
      names=visiblePlan.value.map((p,i)=>render(p.start,i))
    }else{
      if(frameStrategy.value==='keyframes'){
        note='关键帧示例，实际时间和数量由视频索引决定。'
        names=[render(frameStart.value,0)]
      }else{
        names=Array.from({length:estimatedFrames.value},(_,i)=>render(frameStart.value+i*interval.value,i))
        if(frameStrategy.value!=='interval'||deduplicate.value)note='按候选时间预览，实际时间或数量可能变化，序号保留原位置。'
      }
    }
    return {names:sampleNames(uniqueNames(names)),note,error:''}
  }catch(e){return {names:[],note:'',error:friendlyError(e)}}
})
// Keep only byte counters. Reuse samples across range edits, never across codecs or sizes.
const sampleKey=computed(()=>JSON.stringify([imageWidth.value,imageFormat.value,jpegQuality.value]))
const sampleStats=ref({key:'',bytes:0,count:0})
const sampleAverage=computed(()=>{
  const sample=sampleStats.value
  return sample.count&&sample.key===sampleKey.value?sample.bytes/sample.count:0
})
const destination=computed(()=>resumeSession.value?.folder??outputFolder.value)
const access=ref<Access>('unknown')
let accessRevision=0
async function refreshAccess(){
  const current=++accessRevision,folder=destination.value
  if(!folder){access.value='unknown';return}
  access.value='checking'
  const state=await readAccess(folder)
  if(current===accessRevision)access.value=state
}
watch(destination,refreshAccess,{flush:'sync'})
onMounted(()=>window.addEventListener('focus',refreshAccess))
onBeforeUnmount(()=>window.removeEventListener('focus',refreshAccess))
watch(currentPlanKey,()=>{planError.value=''})
const folderLabel=computed(()=>destination.value?.name || (destination.value?'已选目录':''))
const reportCheck=computed(()=>info.value && exportCheck({
  media:info.value,split:mode.value==='split',targetBytes:targetBytes.value,
  minutes:splitStrategy.value==='duration'?splitMinutes.value:null,parts:estimatedParts.value,
  plannedBytes:visiblePlan.value.length?visiblePlan.value.reduce((sum,p)=>sum+p.estimatedBytes,0):null,
  frameCount:estimatedFrames.value,start:frameStart.value,end:frameEnd.value,interval:interval.value,
  width:imageWidth.value,strategy:frameStrategy.value,deduplicate:deduplicate.value,
  resume:resumeEnabled.value||!!resumeSession.value,access:access.value,folder:folderLabel.value,
  picker:fileReadable.value,canvas:typeof OffscreenCanvas!=='undefined',locks:!!navigator.locks,
  nameError:namePreview.value.error,planError:planError.value,
}))
const busyCheck=computed(()=>choosingFolder.value?'正在确认目录':analyzing.value?'正在分析视频':planning.value?'正在规划分割':status.value==='running'?'正在处理':'')
const canRun=computed(()=>!!file.value && !!reportCheck.value && !reportCheck.value.issues.length && !loading.value && !busyCheck.value)
async function confirmAccess(){
  const folder=destination.value
  if(!folder||choosingFolder.value)return false
  choosingFolder.value=true
  try{
    await authorizeResumeFolder(folder)
    if(folder!==destination.value)return false
    errorText.value=''
    return true
  }catch(e){errorText.value=friendlyError(e);return false}
  finally{await refreshAccess();choosingFolder.value=false}
}
async function jumpCheck(target:CheckTarget|'check'){
  if(['split','interval','range','strategy','width','folder'].includes(target)&&wideLayout.value&&!inspectorOpen.value){
    inspectorOpen.value=true
    await nextTick()
  }
  if(target==='folder' && resumeSession.value)target='resume'
  const node=document.getElementById(target==='check'?'export-check':'export-'+target)
  if(!node)return
  if(node instanceof HTMLDetailsElement)node.open=true
  const control=target==='check'||target==='source'?null:node.querySelector<HTMLElement>('input:not(:disabled),button:not(:disabled),[role=spinbutton]')
  if(!control)node.tabIndex=-1
  const focusTarget=control??node
  focusTarget.focus({preventScroll:true})
  node.scrollIntoView({block:'center'})
}
const progressPercent = computed(() => Math.round(progress.value * 100))

let parseRevision = 0
let inspectController: AbortController | null = null
let analysisController: AbortController | null = null
async function loadFile(nextFile?: File | null) {
  if (!nextFile || status.value === 'running') return
  if (nextFile.size === 0) { errorText.value = '无法处理空文件。'; return }
  inspectController?.abort()
  planAbort?.abort();splitPlan.value=[];planKey.value='';planError.value=''
  clearAnalysis()
  inspectController = new AbortController()
  parseRevision += 1
  clearTimeline();resumeSession.value=null
  if(nextFile&&!mediaLibrary.value.includes(nextFile)&&mediaLibrary.value.length<50)mediaLibrary.value.push(nextFile)
  const revision = parseRevision
  resetOutput()
  if (videoUrl.value) URL.revokeObjectURL(videoUrl.value)
  file.value = nextFile
  info.value = null
  videoUrl.value = URL.createObjectURL(nextFile)
  loading.value = true
  errorText.value = ''
  try {
    const signal = inspectController.signal
    const inspected = workspace.cached<VideoInfo>(nextFile, 'video-info') ?? await workspace.run('inspect', nextFile, signal, () => inspectWithWorker(nextFile, signal))
    workspace.cache(nextFile, 'video-info', inspected)
    if (revision === parseRevision) {
      info.value = inspected
      frameStart.value = 0
      frameEnd.value = inspected.duration
    }
  } catch (error) {
    if (revision === parseRevision) errorText.value = `文件信息读取失败：${friendlyError(error)}`
  } finally {
    if (revision === parseRevision) {
      loading.value = false
      inspectController = null
    }
  }
}

function clearAnalysis() {
  analysisController?.abort()
  analysisController = null
  mediaAnalysis.value = null
  analyzing.value = false
  analysisProgress.value = 0
  analysisError.value = ''
}
async function runAnalysis() {
  if (!file.value || !info.value || analyzing.value || status.value === 'running') return
  const targetFile = file.value
  const controller = new AbortController()
  analysisController = controller
  analyzing.value = true
  analysisError.value = ''
  analysisProgress.value = 0
  try {
    const report = workspace.cached<KeyframeStatistics>(targetFile, 'gop') ?? await workspace.run('analyze', targetFile, controller.signal, ctx => analyzeWithWorker(targetFile, controller.signal, fraction => {
      analysisProgress.value = Math.max(0, Math.min(1, fraction)); ctx.progress(fraction)
    }))
    workspace.cache(targetFile, 'gop', report)
    if (!controller.signal.aborted && file.value === targetFile) mediaAnalysis.value = report
  } catch (error) {
    if (!controller.signal.aborted && file.value === targetFile) {
      analysisError.value = friendlyError(error)
    }
  } finally {
    if (analysisController === controller) {
      analyzing.value = false
      analysisController = null
    }
  }
}
function cancelAnalysis() { analysisController?.abort() }

const analysisWarnings = computed(() => {
  const result = mediaAnalysis.value
  if (!result) return []
  const warnings = [...result.warnings]
  if (mode.value === 'split' && splitStrategy.value === 'duration' &&
      result.maxGopSeconds > splitMinutes.value * 60 + 0.001) {
    warnings.push('最长关键帧间隔超过当前目标分割时长，需要增大时长才能保证无损分割。')
  }
  if (mode.value === 'split' && splitStrategy.value === 'size' &&
      result.maxGopVideoBytes > targetBytes.value * 0.95) {
    warnings.push('至少一个视频关键帧组的字节数已超过分割容量预算；加上音轨后更可能无法切割。')
  }
  return warnings
})
const maxAnalysisBitrate = computed(() => Math.max(0.001, ...(mediaAnalysis.value?.bitrateBins ?? [])))

function onInputChange(event: Event) {
  const input = event.target as HTMLInputElement
  void loadFile(input.files?.[0])
  input.value = ''
}
function onDrop(event: DragEvent) {
  dragging.value = false
  if (status.value !== 'running') void loadFile(event.dataTransfer?.files[0])
}
function onDragOver(event: DragEvent) {
  event.preventDefault()
  dragging.value = true
}
function onDragLeave(event: DragEvent) {
  if (!(event.currentTarget as HTMLElement).contains(event.relatedTarget as Node)) dragging.value = false
}
function selectFile() { fileInput.value?.click() }
function resetOutput() {
  parts.value = []
  frames.value.forEach((item) => URL.revokeObjectURL(item.url))
  frames.value = []
  sampleStats.value={key:'',bytes:0,count:0}
  finishedFrames.value = 0
  missedFrames.value=[];filteredCount.value=0
  jobElapsedMs.value = 0
  exportReportJson.value = ''
  reportNotice.value = ''
  savedFrameNames.value = []
  storyboardRevision++
  storyboardBusy.value = false
  storyboardError.value = ''
  status.value = 'idle'
  progress.value = 0
  progressLabel.value = ''
  confirmation.value = false
  lastJobFolder.value = ''
}
function clearFile() {
  if (status.value === 'running') return
  clearTimeline();resumeSession.value=null
  parseRevision++
  planAbort?.abort();splitPlan.value=[];planKey.value='';planError.value=''
  inspectController?.abort()
  inspectController = null
  loading.value = false
  clearAnalysis()
  resetOutput()
  file.value = null
  info.value = null
  errorText.value = ''
  if (videoUrl.value) URL.revokeObjectURL(videoUrl.value)
  videoUrl.value = ''
}
function acceptSubtitleHandoff(event: Event) {
  const data = (event as CustomEvent<{ file: File; subtitle: File }>).detail
  if (!data || !(data.file instanceof File) || !(data.subtitle instanceof File) ||
    status.value === 'running' || containerBusy.value) return
  toolChoice.value=undefined
  showJobs.value=false
  subtitleHandoff.value = { file: data.file, subtitle: data.subtitle }
  containerVisited.value = true
  videoTool.value = 'container'
  mode.value = 'split'
}
onMounted(() => window.addEventListener('frameslice:subtitle-package', acceptSubtitleHandoff))

function changeVideoTool(next: 'split' | 'container') {
  if (containerBusy.value || status.value === 'running' || videoTool.value === next) return
  if (next === 'container') containerVisited.value = true
  toolChoice.value=undefined
  videoTool.value = next
}
function navigateWorkspace(next: Mode | 'jobs') {
  toolChoice.value=undefined
  if (next === 'jobs') {
    jobsVisited.value = showJobs.value = true
  } else if (next === mode.value) {
    showJobs.value = false
  } else if (status.value !== 'running' && !containerBusy.value) {
    showJobs.value = false
    changeMode(next)
  }
}

function changeMode(next: Mode) {
  if (status.value === 'running' || containerBusy.value || next === mode.value) return
  if (next === 'captions') captionVisited.value = true
  // The #captions fragment is only a compatibility deep link.
  // Switching tool tabs must stay in the same page without navigation.
  if (window.location.hash === '#captions') {
    window.history.replaceState(null, '', window.location.pathname + window.location.search)
  }
  // Switching between video tools resets the prior tool's result, but entering
  // and leaving the subtitle editor must not destroy either workspace's state.
  toolChoice.value=undefined
  if (mode.value !== 'captions' && next !== 'captions') {
    resetOutput()
    errorText.value = ''
  }
  mode.value = next
}
async function pickFolder() {
  if (choosingFolder.value || status.value==='running') return false
  choosingFolder.value = true
  const source=file.value, tool=mode.value
  try {
    const folder = await chooseFolder()
    if(source!==file.value || tool!==mode.value || resumeSession.value) return false
    outputFolder.value = folder
    selectedFolderName.value = folder.name || '已选目录'
    errorText.value = ''
    return true
  } catch (error) {
    if (!(error instanceof DOMException && error.name === 'AbortError')) errorText.value = friendlyError(error)
    return false
  } finally {
    choosingFolder.value = false
  }
}
function addPreview(snapshot: FrameSnapshot) {
  const preview: FramePreview = {
    name: snapshot.name, timestamp: snapshot.timestamp, sharpness:snapshot.sharpness,
    url: URL.createObjectURL(snapshot.blob),
    blob: outputFolder.value ? undefined : snapshot.blob,
  }
  sampleStats.value.bytes+=snapshot.blob.size
  sampleStats.value.count++
  frames.value.push(preview)
  const max = outputFolder.value||resumeSession.value ? 16 : 30
  while (frames.value.length > max) {
    const old = frames.value.shift()
    if (old) URL.revokeObjectURL(old.url)
  }
}
async function previewSplitPlan(){
  if(!file.value||!info.value||planning.value||status.value==='running')return
  const target=file.value,key=currentPlanKey.value,controller=new AbortController();planAbort=controller;planning.value=true;planError.value=''
  try{await workspace.run('analyze',target,controller.signal,ctx=>runWorkerJob({mode:'split',file:target,folder:null,planOnly:true,maxBytes:targetBytes.value,manualCuts:manualCuts.value.length?[...manualCuts.value]:undefined,maxSeconds:splitStrategy.value==='duration'?splitMinutes.value*60:undefined,verificationLevel:verificationLevel.value},controller.signal,{onProgress:(p,l)=>ctx.progress(p,l),onSegment:()=>{},onPreview:()=>{},onPlan:entries=>{if(!controller.signal.aborted&&file.value===target&&key===currentPlanKey.value){splitPlan.value=entries;planKey.value=key}}}))}
  catch(e){if(!controller.signal.aborted&&key===currentPlanKey.value&&file.value===target)planError.value=friendlyError(e)}finally{if(planAbort===controller){planning.value=false;planAbort=null}}
}
function requestRetry(job:MediaJob){
  if(status.value==='running'||containerBusy.value||!job.retry)return
  resumeSession.value=null;retryTarget.value=job;retryNotice.value='请选择原始视频以重新关联。'
  const input=document.createElement('input');input.type='file';input.accept='video/*,.mp4,.mov,.mkv,.webm';input.onchange=e=>void relinkRetry(e);input.click()
}
async function relinkRetry(event:Event){
  const input=event.target as HTMLInputElement,target=retryTarget.value,selected=input.files?.[0];input.value='';retryTarget.value=null
  if(!target?.retry||!selected)return
  try{
    if(selected.size!==target.asset.bytes||await sampleFingerprint(selected)!==target.retry.fingerprint)throw Error('源文件大小或抽样指纹不一致，拒绝重新关联。')
    const params=target.retry.parameters
    changeMode(params.mode);if(params.mode==='split')changeVideoTool('split')
    await loadFile(selected)
    if(file.value!==selected||!info.value)throw Error('源媒体读取失败')
    naming.value=params.naming??defaultNaming.value
    if(params.mode==='split'){
      splitStrategy.value=params.maxSeconds===undefined?'size':'duration';sizeUnit.value='GB';size.value=params.maxBytes/1e9;splitMinutes.value=(params.maxSeconds??600)/60;verificationLevel.value=params.verificationLevel;manualCuts.value=params.manualCuts??[]
    }else{interval.value=params.interval;frameStart.value=params.startTime;frameEnd.value=params.endTime;imageFormat.value=params.format;imageWidth.value=params.width;jpegQuality.value=params.quality;frameStrategy.value=params.strategy??'interval';deduplicate.value=!!params.deduplicate;candidateCount.value=params.candidates??3;minSharpness.value=params.minSharpness??0;sceneThreshold.value=params.sceneThreshold??.24}
    outputFolder.value=null;selectedFolderName.value=''
    resumeSession.value=target.retry.resumeId?await loadResumeSession(target.retry.resumeId)??null:null
    resumeEnabled.value=!!resumeSession.value
    retryNotice.value=resumeSession.value?'已恢复参数与原目录引用，点击开始后验证完整源文件和历史输出。':'已恢复参数；请选择新目录重新处理。'
  }catch(e){retryNotice.value=friendlyError(e)}
}
// Checkpoints go first: a locked session aborts the whole clear, so no job loses its resume record.
async function clearJobHistory(){
  const keep=[...(loadBatch()?.sessions??[])];if(resumeSession.value)keep.push(resumeSession.value.id)
  const ids=workspace.clearableResumeIds(keep)
  try{for(let i=0;i<ids.length;i+=50)await forgetResumeSessions(ids.slice(i,i+50))}catch(e){errorText.value='历史未清理：'+friendlyError(e);return}
  workspace.clearHistory()
}
async function start(previewOnly = false) {
  if (!canRun.value || (previewOnly && !canPreviewFrames.value)) return
  if (!file.value || !info.value || planning.value || status.value === 'running') return
  const original=file.value,originalMode=mode.value
  if(destination.value && !await confirmAccess())return
  if (!previewOnly && !resumeSession.value && !outputFolder.value && supportsFolderWrite()) {
    if (!await pickFolder() || !await confirmAccess()) return
  }
  if(!canRun.value||file.value!==original||mode.value!==originalMode)return
  if(!previewOnly && (mode.value==='split'||resumeEnabled.value||estimatedFrames.value>30)&&!destination.value)return
  const currentFile = file.value
  const currentInfo = info.value
  const controller = new AbortController()
  currentAbort.value = controller
  resetOutput()
  sampleStats.value.key=sampleKey.value
  status.value = 'running'
  errorText.value = ''
  progressLabel.value = '准备处理…'
  try {
    // Every task receives its own subfolder so an earlier export is never overwritten.
    const jobFolder = resumeSession.value?.folder ?? (outputFolder.value
      ? await outputFolder.value.getDirectoryHandle(
          `${baseName(currentFile.name)}_${mode.value}_${Date.now()}_${crypto.randomUUID().slice(0, 6)}`,
          { create: true },
        )
      : null)
    if(resumeEnabled.value && jobFolder && !resumeSession.value)resumeSession.value=await createResumeSession(jobFolder)
    if (jobFolder) lastJobFolder.value = `${selectedFolderName.value}/${jobFolder.name}`
    if (controller.signal.aborted) throw new DOMException('任务已取消', 'AbortError')
    const payload: WorkerPayload = mode.value === 'split'
      ? {
          mode: 'split', file: currentFile, folder: jobFolder,
          maxBytes: targetBytes.value,
          maxSeconds: splitStrategy.value === 'duration'&&!manualCuts.value.length ? splitMinutes.value * 60 : undefined,
          manualCuts:manualCuts.value.length?[...manualCuts.value]:undefined,
          verificationLevel: verificationLevel.value,
        }
      : {
          mode: 'frames', file: currentFile, folder: jobFolder,
          duration: currentInfo.duration, interval: interval.value,
          startTime: frameStart.value, endTime: frameEnd.value,
          format: imageFormat.value, width: imageWidth.value, quality: jpegQuality.value,
          strategy:frameStrategy.value,deduplicate:deduplicate.value,...(frameStrategy.value==='sharpest'?{candidates:candidateCount.value,minSharpness:minSharpness.value}:frameStrategy.value==='scene'?{sceneThreshold:sceneThreshold.value}:{}),
        }
    const retryParameters:RetryParameters=payload.mode==='split'?{mode:'split',maxBytes:payload.maxBytes,maxSeconds:payload.maxSeconds,manualCuts:payload.manualCuts,verificationLevel:payload.verificationLevel}:{mode:'frames',interval:payload.interval,startTime:payload.startTime,endTime:payload.endTime,format:payload.format,width:payload.width,quality:payload.quality,strategy:payload.strategy,deduplicate:payload.deduplicate,candidates:payload.candidates,minSharpness:payload.minSharpness,sceneThreshold:payload.sceneThreshold}
    // Omit defaults so earlier journal configuration fingerprints remain valid.
    if(naming.value!==defaultNaming.value){
      payload.naming=naming.value
      retryParameters.naming=naming.value
    }
    const resumeId=resumeSession.value?.id
    if(resumeId)payload.resumeId=resumeId
    const fingerprint=await sampleFingerprint(currentFile)
    const summary = await workspace.run(payload.mode, currentFile, controller.signal, async ctx => {
      const result=await runWorkerJob(payload, controller.signal, {
      onProgress: (value, text) => { progress.value = value; progressLabel.value = text; ctx.progress(value, text) },
      onSegment: part => { parts.value.push(part); ctx.checkpoint(part.filename) },
      onPreview: addPreview,
      onSaved: name => { savedFrameNames.value.push(name); ctx.checkpoint(name) },
      onMissed: time=>missedFrames.value.push(time),
      onFiltered:()=>filteredCount.value++,
      onPlan: entries=>{splitPlan.value=entries;planKey.value=currentPlanKey.value},
      })
      // Only the plain interval strategy retries; smart strategies report undecodable candidates as they are.
      if(missedFrames.value.length)ctx.partial(retriesMissedFrames.value?'存在遗漏帧，已重试':'存在未解码的候选帧')
      return result
    },{fingerprint,parameters:retryParameters,resumeId})
    jobElapsedMs.value = summary.elapsedMs
    if (mode.value === 'frames') finishedFrames.value = summary.count
    // Human-readable JSON alongside the media outputs; no original file paths.
    const report = createExportManifest({
      source: currentInfo,
      mode: mode.value === 'split' ? 'split' : 'frames',
      settings: mode.value === 'split'
        ? { strategy: splitStrategy.value, targetBytes: splitStrategy.value === 'size' ? targetBytes.value : null,
            maxSeconds: splitStrategy.value === 'duration' ? splitMinutes.value * 60 : null,
            verificationLevel: verificationLevel.value,manualCuts:manualCuts.value }
        : { intervalSeconds: interval.value, startSeconds: frameStart.value,
            endSeconds: frameEnd.value, format: imageFormat.value,
            width: imageWidth.value, quality: jpegQuality.value,strategy:frameStrategy.value,deduplicate:deduplicate.value,candidates:candidateCount.value,minSharpness:minSharpness.value,sceneThreshold:sceneThreshold.value,filteredCount:filteredCount.value },
      parts: parts.value,
      images: jobFolder ? savedFrameNames.value : frames.value.map(item => item.name),
      completedFrames: finishedFrames.value,
      missedFrames: missedFrames.value,
      elapsedMs: summary.elapsedMs,
    })
    exportReportJson.value = JSON.stringify(report, null, 2)
    if (jobFolder) {
      try {
        const reportSignal=new AbortController().signal
        await inspectDirectory(jobFolder,['frameslice-report.json'],false,reportSignal)
        await requireVacant(jobFolder,'frameslice-report.json',reportSignal)
        await saveBlob(jobFolder, 'frameslice-report.json',
          new Blob([exportReportJson.value], { type: 'application/json' }), reportSignal)
        reportNotice.value = '处理报告已保存到输出目录'
      } catch (error) {
        reportNotice.value = '自动保存报告失败，可以点击下方按钮下载：' + friendlyError(error)
      }
    }
    status.value = 'done'
    if(!missedFrames.value.length)resumeSession.value=null
    progress.value = 1
    progressLabel.value = mode.value === 'split'
      ? `已封装并校验 ${parts.value.length} 个 MP4 片段`
      : `已生成 ${finishedFrames.value} 张图片${missedFrames.value.length?'，仍遗漏 '+missedFrames.value.length+' 张':''}`
  } catch (error) {
    status.value = controller.signal.aborted ? 'canceled' : 'error'
    errorText.value = friendlyError(error)
    progressLabel.value = status.value === 'canceled' ? '已取消' : '处理失败'
  } finally {
    currentAbort.value = null
  }
}
function cancel() { currentAbort.value?.abort() }
function savePreview(preview: FramePreview) {
  if (!preview.blob) return
  downloadBlob(preview.blob, preview.name)
}
function downloadManifest() {
  if (!exportReportJson.value || !file.value) return
  downloadBlob(new Blob([exportReportJson.value], { type: 'application/json;charset=utf-8' }),
    baseName(file.value.name) + '_report.json')
}
async function downloadStoryboard() {
  if (!frames.value.length || storyboardBusy.value || !file.value) return
  const revision=++storyboardRevision,source=file.value,previews=[...frames.value]
  storyboardBusy.value = true
  storyboardError.value = ''
  try {
    const blob = await createStoryboard(previews, source.name)
    if(revision===storyboardRevision&&file.value===source)downloadBlob(blob, baseName(source.name) + '_storyboard.jpg')
  } catch (error) {
    if(revision===storyboardRevision)storyboardError.value = friendlyError(error)
  } finally {
    if(revision===storyboardRevision)storyboardBusy.value = false
  }
}
function retry() { resetOutput(); errorText.value = '' }

function warnOnUnload(event: BeforeUnloadEvent) {
  if (status.value === 'running' || containerBusy.value || workspace.hasActive()) {
    event.preventDefault()
    event.returnValue = ''
  }
}
window.addEventListener('beforeunload', warnOnUnload)

onBeforeUnmount(() => {
  storyboardRevision++
  clearTimeline()
  unsubscribeJobs()
  window.removeEventListener('frameslice:subtitle-package', acceptSubtitleHandoff)
  inspectController?.abort()
  analysisController?.abort()
  planAbort?.abort()
  window.removeEventListener('beforeunload', warnOnUnload)
  currentAbort.value?.abort()
  if (videoUrl.value) URL.revokeObjectURL(videoUrl.value)
  for (const preview of frames.value) URL.revokeObjectURL(preview.url)
})
</script>

<template>
  <Toolbox v-if="toolsOpen" :busy="toolsBlocked" @choose="chooseTool" @close="closeTools"/>
  <SplitterGroup id="frameslice-workbench" direction="horizontal" auto-save-id="frameslice-workbench-v2" :keyboard-resize-by="1" class="app-shell fs-workbench fs-reka-workbench" :class="{ 'caption-active': mode === 'captions'&&!showJobs, 'jobs-active':showJobs, 'inspector-hidden':!inspectorOpen }" :style="{'--fs-left-width':leftWidth+'px','--fs-right-width':rightWidth+'px'}">
    <SplitterPanel id="frameslice-resources" :order="1" size-unit="px" :default-size="leftWidth" :min-size="190" :max-size="320" as="aside" class="sidebar">
      <WorkspaceNav :source="mode" :current="showJobs?'jobs':mode" :busy="status==='running'||containerBusy" :active-jobs="activeJobs"
        @navigate="navigateWorkspace" @toolbox="toolsOpen=true"/>
      <div class="fs-sidebar-collections">
      <MediaResourceLibrary :assets="mediaLibrary" :current="file" :disabled="status==='running'||containerBusy" @import="importMedia" @select="loadFile" @remove="removeMedia"/>
      <CollapsibleRoot class="fs-job-history">
        <CollapsibleTrigger class="fs-history-trigger fs-collection-heading"><span><ListChecks :size="14"/>任务记录</span><span class="fs-collection-count">{{activeJobs ? activeJobs+' 进行中' : recentJobs.length}}<ChevronDown :size="13" class="fs-history-chevron"/></span></CollapsibleTrigger><CollapsibleContent>
        <div v-if="!recentJobs.length" class="fs-collection-empty">暂无任务</div>
        <div v-for="job in recentJobs.slice(0, 8)" :key="job.id" class="fs-job-row fs-resource-item" :title="job.error?.message || job.asset.name">
          <div class="fs-resource-line"><FileVideo :size="15" class="fs-resource-icon"/><div class="fs-resource-copy"><strong>{{ job.asset.name }}</strong><span class="fs-resource-meta"><small>{{ jobLabels[job.type] }}</small><JobStatus :status="job.status" :label="jobStates[job.status]||job.status"/></span></div></div>
          <WorkbenchProgress v-if="['queued','running','canceling'].includes(job.status)" :value="job.progress" :max="1" label="任务进度" />
          <small v-if="job.checkpoint">已写入 {{ job.checkpoint.count }} 项</small>
          <button v-if="job.retry && (job.retry.resumeId || ['failed','canceled','interrupted','partial'].includes(job.status))" type="button" class="fs-job-clear" @click="requestRetry(job)">重新关联并重试</button>
        </div>
        <p v-if="retryNotice" role="status">{{retryNotice}}</p>
        <div v-if="recentJobs.length" class="fs-collection-actions"><button type="button" class="fs-job-clear" @click="showJobs=true;jobsVisited=true">查看全部</button><HistoryClear :disabled="activeJobs===recentJobs.length" @confirm="workspace.clearHistory()"/></div>
      </CollapsibleContent></CollapsibleRoot>
      </div>
      <SidebarStatus v-model="theme" :version="version" @update:model-value="applyTheme"/>
    </SplitterPanel>
    <SplitterResizeHandle id="frameslice-resource-handle" class="fs-reka-handle" aria-label="调整资源栏宽度" :disabled="!wideLayout"/>
    <SplitterPanel id="frameslice-editor" :order="2" :min-size="30" as="main" class="workspace">
      <WorkspaceHeader :title="(!showJobs && toolChoice?.title)||pageDescriptor.title" :description="(!showJobs && toolChoice?.hint)||pageDescriptor.description" :icon="pageDescriptor.icon">
        <WorkbenchButton v-if="wideLayout&&!showJobs&&mode!=='captions'&&!(mode==='split'&&videoTool==='container')" :label="inspectorOpen?'隐藏检查器':'显示检查器'" :aria-pressed="inspectorOpen" class="fs-inspector-toggle" @click="inspectorOpen=!inspectorOpen;saveLayout()"><PanelRight :size="16"/><span>检查器</span></WorkbenchButton><div ref="actionTarget" class="fs-primary-target"></div>
      </WorkspaceHeader>
      <JobCenter v-if="jobsVisited" v-show="showJobs" :jobs="recentJobs" :labels="jobLabels" :states="jobStates" @retry="job=>{showJobs=false;requestRetry(job)}" @clear="clearJobHistory"/>
      <div v-if="captionVisited" v-show="!showJobs && mode === 'captions'" class="caption-page fs-workspace-body">
        <CaptionWorkspace />
      </div>

      <div v-show="!showJobs && mode !== 'captions'" class="content fs-workspace-body">

        <div class="fs-source-toolbar"><h2>{{mode==='split'&&videoTool==='container'?'媒体操作':'源视频'}}</h2><div v-if="mode === 'split'" class="video-tool-switch" role="group" aria-label="视频工具操作">
          <button type="button" :class="{ active: videoTool === 'split' }" :aria-pressed="videoTool==='split'" :disabled="status === 'running' || containerBusy" @click="changeVideoTool('split')"><Scissors :size="15"/> 无损分割</button>
          <button type="button" :class="{ active: videoTool === 'container' }" :aria-pressed="videoTool==='container'" :disabled="status === 'running' || containerBusy" @click="changeVideoTool('container')"><PackageOpen :size="15"/> 轨道提取与封装</button>
        </div></div>
        <ContainerWorkspace :choice="toolChoice" v-if="containerVisited" v-show="mode === 'split' && videoTool === 'container'" :initial-file="file" :handoff="subtitleHandoff" @busy="containerBusy = $event"/>
        <div v-show="mode !== 'split' || videoTool === 'split'">
        <input ref="fileInput" type="file" accept="video/*,.mp4,.m4v,.mov,.mkv,.webm" class="visually-hidden" @change="onInputChange" />
        <ImportSurface v-if="!file" :frames="mode==='frames'" :dragging="dragging"
          :disabled="status==='running'||containerBusy||!!resumeSession"
          v-model:strategy="splitStrategy" v-model:size="size" v-model:unit="sizeUnit"
          v-model:minutes="splitMinutes" v-model:interval="interval" v-model:frame-strategy="frameStrategy"
          @select="selectFile" @dragover="onDragOver" @dragleave="onDragLeave" @drop="onDrop"/>
        <section v-else id="export-source" class="file-card">
          <div class="file-preview">
            <Film :size="23" class="file-preview-icon"/>
          </div>
          <div class="file-meta">
            <div class="file-name" :title="file.name">{{ file.name }}</div>
            <div class="file-sub"><span>{{ humanBytes(file.size) }}</span><span class="separator-dot"></span><span>{{ info ? humanTime(info.duration) : loading ? '读取信息中…' : '无法读取媒体信息' }}</span><template v-if="info"><span class="separator-dot"></span><span>{{ info.width }} × {{ info.height }}</span></template></div>
            <div class="file-codec" v-if="info"><span>{{ info.videoCodec }}</span><span v-if="info.audioCodec">{{ info.audioCodec }}</span></div>
          </div>
          <div class="file-state"><span class="status-pill" :data-state="info?'ready':loading?'loading':'error'" role="status" :aria-label="info?'媒体已就绪':loading?'正在解析媒体':'媒体读取失败'"><Check v-if="info" :size="13"/><span v-else-if="loading" class="small-spinner"></span><X v-else :size="13"/>{{ info ? '已就绪' : loading ? '解析中' : '读取失败' }}</span><button type="button" :disabled="status === 'running'" class="file-remove" @click="clearFile" title="移除文件"><X :size="17"/></button></div>
        </section>

        <section v-if="file&&info" class="fs-preview-panel" aria-label="视频预览"><div class="fs-preview-header"><h2>视频预览</h2><span>{{humanTime(timelineTime)}} / {{humanTime(info.duration)}}</span></div><media-controller class="fs-media-player" :style="playerStyle" noautohide="" gesturesdisabled="" nohotkeys="" tabindex="0" aria-label="源媒体播放控制" @keydown="playerShortcut">
<video ref="previewVideo" :key="videoUrl" :src="videoUrl" slot="media" playsinline preload="metadata" :controls="!playerReady" aria-label="源视频播放器" @volumechange="e=>savePlayback(e.target as HTMLVideoElement)" @ratechange="e=>savePlayback(e.target as HTMLVideoElement)" @timeupdate="e=>{const v=e.target as HTMLVideoElement;if(Number.isFinite(v.currentTime))timelineTime=v.currentTime}" @loadedmetadata="e=>{restorePlayback(e.target as HTMLVideoElement);if(timelineTime>0)seekTimeline(timelineTime)}"/>
<media-loading-indicator v-if="playerReady" slot="centered-chrome"></media-loading-indicator>
<div v-if="playerReady" class="fs-player-controls" noautohide="">
  <media-time-range></media-time-range>
  <media-control-bar>
    <media-seek-backward-button seekoffset="5"></media-seek-backward-button><media-play-button></media-play-button><media-seek-forward-button seekoffset="5"></media-seek-forward-button>
    <media-time-display showduration=""></media-time-display><span class="fs-player-spacer"></span>
    <media-mute-button></media-mute-button><media-volume-range></media-volume-range><media-playback-rate-menu-button></media-playback-rate-menu-button><media-pip-button></media-pip-button><media-fullscreen-button></media-fullscreen-button>
  </media-control-bar>
</div><media-playback-rate-menu v-if="playerReady" anchor="auto" hidden rates="0.25 0.5 0.75 1 1.25 1.5 2"></media-playback-rate-menu></media-controller><p v-if="playerFailed" class="fs-preview-hint" role="status">专业播放器加载失败，已使用浏览器原生控件。</p><p v-if="info" class="fs-preview-hint">预览取决于浏览器解码支持；无损处理仍以媒体引擎校验为准。</p></section>
        <MediaTimeline v-if="file && info" :source="videoUrl" :duration="info.duration" :time="timelineTime" :thumbnails="timelineThumbnails" :keys="mode==='frames'?(mediaAnalysis?.keyframeIndex??[]):(mediaAnalysis?.safeKeyframeIndex??[])" :cuts="manualCuts" :disabled="status==='running'" :loading="timelineLoading" :mode="mode==='frames'?'frames':'split'" :start="frameStart" :end="frameEnd" @seek="seekTimeline" @load="loadTimeline" @cancel="timeline.cancel" @move-cut="moveManualCut" @range="(s,e)=>{frameStart=s;frameEnd=e}" @cut="addManualCut" @remove="t=>manualCuts=manualCuts.filter(x=>x!==t)"/>
        <section v-if="file && info" class="fs-analysis" aria-label="视频体检与关键帧分析">
          <div class="fs-analysis-header">
            <div class="fs-analysis-heading">
              <div class="fs-analysis-icon"><SlidersHorizontal :size="17"/></div>
              <div><strong>视频体检</strong><span>按需扫描关键帧与码率，不重新编码</span></div>
            </div>
            <button v-if="!analyzing" type="button" class="fs-tool-button"
              :disabled="status === 'running'" @click="runAnalysis">
              <RotateCcw v-if="mediaAnalysis" :size="14"/><Play v-else :size="14"/>
              {{ mediaAnalysis ? '重新分析' : '分析视频' }}
            </button>
            <button v-else type="button" class="fs-tool-button" @click="cancelAnalysis"><X :size="14"/> 取消分析</button>
          </div>
          <div v-if="analyzing" class="fs-analysis-progress" role="status">
            <div class="fs-analysis-track"><div :style="{ width: Math.round(analysisProgress * 100) + '%' }"></div></div>
            <span>正在后台分析媒体索引 · {{ Math.round(analysisProgress * 100) }}%</span>
          </div>
          <p v-if="analysisError" class="fs-analysis-warning">{{ analysisError }}</p>
          <template v-if="mediaAnalysis">
            <div class="fs-analysis-metrics">
              <div><span>关键帧数量</span><strong>{{ mediaAnalysis.keyframeCount.toLocaleString() }}</strong></div>
              <div><span>最长 GOP</span><strong>{{ mediaAnalysis.maxGopSeconds.toFixed(2) }} <small>秒</small></strong></div>
              <div><span>平均视频码率</span><strong>{{ mediaAnalysis.averageVideoMbps.toFixed(2) }} <small>Mbps</small></strong></div>
              <div><span>最大 GOP 数据量</span><strong>{{ humanBytes(mediaAnalysis.maxGopVideoBytes) }}</strong></div>
            </div>
            <div class="fs-analysis-chart-heading"><span>视频码率分布</span><span>48 个时间区间 · 非音轨码率</span></div>
            <div class="fs-analysis-chart" role="img" aria-label="视频码率随时间变化的柱状图">
              <span v-for="(rate, index) in mediaAnalysis.bitrateBins" :key="index"
                :title="'区间 ' + (index + 1) + ' / 48 · ' + rate.toFixed(2) + ' Mbps'"
                :style="{ height: Math.max(3, rate / maxAnalysisBitrate * 100) + '%' }"></span>
            </div>
            <div class="fs-analysis-chart-footer"><span>00:00:00</span><span>{{ humanTime(mediaAnalysis.duration) }}</span></div>
            <div class="fs-analysis-assessment" :class="{ caution: analysisWarnings.length || !mediaAnalysis.structurallyEligible }">
              <ShieldCheck v-if="!analysisWarnings.length && mediaAnalysis.structurallyEligible" :size="15"/>
              <AlertTriangle v-else :size="15"/>
              <span>{{ analysisWarnings.length ? '发现可能影响无损分割的情况' :
                mediaAnalysis.structurallyEligible ? '容器与轨道结构满足当前无损分割的基本前提' : '当前文件结构存在分割限制' }}</span>
            </div>
            <p v-for="(message, index) in analysisWarnings" :key="index" class="fs-analysis-warning">{{ message }}</p>
            <p class="fs-analysis-disclaimer">提示：结果根据媒体索引的元数据推算，不保证所有标记的关键帧均可解码；最终以导出后的 MP4 校验为准。</p>
          </template>
        </section>

        <Teleport :to="settingsTarget || 'body'" :disabled="!settingsInInspector"><section class="fs-output-settings" aria-label="输出设置"><div class="step-head step-two"><h2>输出设置</h2>
          <OutputPresets :key="mode" :settings="outputSettings" :locked="presetLock"
            :resume-enabled="resumeEnabled" @apply="applyOutputSettings"/>
        </div>
        <section class="config-panel" v-if="mode === 'split'">
          <div class="config-row">
            <div class="setting-copy"><div class="setting-icon"><Scissors :size="19"/></div><div><strong>分割方式</strong></div></div>
            <WorkbenchChoice v-model="splitStrategy" label="分割方式" :disabled="status==='running'" :options="([{value:'size',label:'按文件大小'},{value:'duration',label:'按视频时长'}] as const)"/>
          </div>
          <div v-if="splitStrategy === 'size'" id="export-split" class="config-row">
            <div class="setting-copy"><div class="setting-icon"><Layers2 :size="19"/></div><div><strong>单个文件大小</strong></div></div>
            <div class="config-control"><WorkbenchNumber  v-model="size" :disabled="status === 'running'" :min="minSplitSize(sizeUnit)" :step="0.1"   label="每份目标大小"/><WorkbenchSelect v-model="sizeUnit" label="单位" :disabled="status==='running'" :options="([{value:'GB',label:'GB'},{value:'GiB',label:'GiB'}] as const)"/></div>
          </div>
          <div v-else id="export-split" class="config-row">
            <div class="setting-copy"><div class="setting-icon"><Clock3 :size="19"/></div><div><strong>每段视频时长</strong></div></div>
            <div class="config-control"><WorkbenchNumber  v-model="splitMinutes" :disabled="status === 'running'" :min="0.01" :max="100000" :step="0.5"   label="每段时长（分钟）"/><span class="input-suffix">分钟</span></div>
          </div>
          <div class="config-row">
            <div class="setting-copy"><div class="setting-icon"><ShieldCheck :size="19"/></div><div><strong>输出完整性校验</strong><span>深度校验额外逐包读取 CRC32</span></div></div>
            <WorkbenchSelect v-model="verificationLevel" label="视频输出校验等级" :disabled="status==='running'" :options="([{value:'quick',label:'快速校验（推荐）'},{value:'deep',label:'逐包深度校验'}] as const)"/>
          </div>
          <div id="export-folder" class="config-row last">
            <div class="setting-copy"><div class="setting-icon"><FolderOpen :size="19"/></div><div><strong>保存位置</strong><span>{{ resumeSession?.folder.name || selectedFolderName || (fileReadable?'请指定本地输出目录':'当前浏览器不支持目录选择') }}</span></div></div>
            <button type="button" :disabled="choosingFolder || status === 'running' || !fileReadable || !!resumeSession" class="secondary-button" @click="pickFolder"><Folder :size="15"/>{{ selectedFolderName ? '更换目录' : '选择目录' }}</button>
          </div>
          <div class="config-footnote"><Info :size="16"/><span>无损切割按关键帧对齐，不能精确均分。支持单视频轨、最多一条音轨。</span></div>
        </section>

        <section class="config-panel" v-else>
          <div id="export-strategy" class="config-row"><div class="setting-copy"><div><strong>抽帧策略</strong></div></div><WorkbenchSelect v-model="frameStrategy" label="抽帧策略" :disabled="status==='running'" :options="([{value:'interval',label:'定时抽帧'},{value:'sharpest',label:'最清晰帧'},{value:'scene',label:'场景变化'},{value:'keyframes',label:'关键帧'}] as const)"/></div>
          <div v-if="frameStrategy==='sharpest'" class="config-row"><label>每窗口候选数 <WorkbenchNumber  v-model="candidateCount" :min="1" :max="12" :disabled="status==='running'" label="每窗口候选数"/></label><label>最低清晰度 <WorkbenchNumber  v-model="minSharpness" :min="0" :max="260100" :step="10" :disabled="status==='running'" label="最低清晰度"/></label></div>
          <div v-if="frameStrategy==='scene'" class="config-row"><label>场景差异阈值 {{sceneThreshold.toFixed(2)}} <input type="range" v-model.number="sceneThreshold" min="0" max="1" step=".01" :disabled="status==='running'"/></label></div>
          <div class="config-row"><WorkbenchCheckbox v-model="deduplicate" :disabled="status==='running'">过滤最近 64 张近似重复画面</WorkbenchCheckbox></div>
          <div id="export-interval" class="config-row"><div class="setting-copy"><div class="setting-icon"><Clock3 :size="19"/></div><div><strong>截图间隔</strong></div></div><div class="config-control"><WorkbenchNumber   :min="0.1" :max="36000" :step="0.5" v-model="interval" :disabled="status === 'running'"  label="抽帧间隔秒数"/><span class="input-suffix">秒</span></div></div>
          <div id="export-range" class="config-row"><div class="setting-copy"><div class="setting-icon"><SlidersHorizontal :size="19"/></div><div><strong>截图时间范围</strong></div></div><div class="range-control"><WorkbenchNumber   :min="0" :max="info?.duration" :step="0.1" v-model="frameStart" :disabled="status === 'running'"  label="截图开始秒数"/><span>至</span><WorkbenchNumber   :min="0" :max="info?.duration" :step="0.1" v-model="frameEnd" :disabled="status === 'running'"  label="截图结束秒数"/><span>秒</span></div></div>
          <div class="config-row"><div class="setting-copy"><div class="setting-icon"><ImageIcon :size="19"/></div><div><strong>图片格式</strong></div></div><WorkbenchSelect v-model="imageFormat" label="图片格式" :disabled="status==='running'" :options="([{value:'image/jpeg',label:'JPEG'},{value:'image/png',label:'PNG'},{value:'image/webp',label:'WebP'}] as const)"/></div>
          <div id="export-width" class="config-row"><div class="setting-copy"><div class="setting-icon"><SlidersHorizontal :size="19"/></div><div><strong>输出分辨率</strong><span>不放大原图</span></div></div><WorkbenchSelect v-model="imageWidth" label="最大输出宽度" :disabled="status==='running'" :options="([{value:0,label:'原始尺寸'},{value:1280,label:'1280 px'},{value:1920,label:'1920 px'},{value:3840,label:'3840 px'}] as const)"/></div>
          <div v-if="imageFormat !== 'image/png'" class="config-row"><div class="setting-copy"><div class="setting-icon"><SlidersHorizontal :size="19"/></div><div><strong>图片压缩质量</strong></div></div><div class="range-control"><SliderRoot class="fs-slider" :model-value="[jpegQuality]" :min="0.5" :max="1" :step="0.05" :disabled="status==='running'" @update:model-value="v=>{if(v?.length)jpegQuality=v[0]}"><SliderTrack class="fs-slider-track"><SliderRange class="fs-slider-range"/></SliderTrack><SliderThumb class="fs-slider-thumb" aria-label="截图质量"/></SliderRoot><span>{{ Math.round(jpegQuality * 100) }}%</span></div></div>
          <div id="export-folder" class="config-row last"><div class="setting-copy"><div class="setting-icon"><FolderOpen :size="19"/></div><div><strong>保存位置</strong><span>{{ folderLabel || (fileReadable?(canPreviewFrames?'可保存到目录，或仅生成预览':'请选择输出目录'):'不支持目录选择，最多 30 张单独下载') }}</span></div></div><button type="button" :disabled="choosingFolder || status === 'running' || !fileReadable || !!resumeSession" class="secondary-button" @click="pickFolder"><Folder :size="15"/>{{ selectedFolderName ? '更换目录' : '选择目录' }}</button></div>
          <button v-if="canPreviewFrames" class="fs-tool-button fs-preview-only" type="button" :disabled="!canRun" @click="start(true)">仅生成预览（最多 30 张）</button>
          <div class="config-footnote"><Info :size="16"/><span>HEVC、AV1 解码取决于浏览器支持。</span></div>
        </section>

        </section></Teleport>
        <section id="export-plan" v-if="file && info && mode==='split'" class="fs-analysis">
          <div class="fs-analysis-header"><strong>GOP 分割规划预览</strong><button v-if="!planning" class="secondary-button" type="button" :disabled="status==='running'" @click="previewSplitPlan">预览分割计划</button><button v-else type="button" class="secondary-button" @click="planAbort?.abort()">取消规划</button></div>
          <p v-if="planError" class="fs-analysis-warning">{{planError}}</p>
          <p v-if="visiblePlan.length">{{visiblePlan.length}} 个片段 · 下列为媒体包估算，不含实际容器封装开销。</p>
          <div v-for="(part,i) in visiblePlan.slice(0,50)" :key="i" class="fs-job-row"><strong>片段 {{i+1}} · {{humanTime(part.start)}} – {{humanTime(part.end)}}</strong><small>{{humanBytes(part.estimatedBytes)}} · 视频 {{part.videoPackets}} 包 / 音频 {{part.audioPackets}} 包</small></div>
          <p v-if="visiblePlan[0]?.excludedPreroll" class="fs-analysis-warning">首段不复制 {{visiblePlan[0].excludedPreroll.packets}} 个 AAC 前置包（完全位于视频开始之前），将写入报告。</p>
          <p v-if="visiblePlan.length>50">仅显示前 50 段。</p>
        </section>
        <details id="export-naming" v-if="file && info" class="fs-analysis fs-names">
          <summary>导出文件名 <span>{{ namePreview.error || namePreview.names[0] }}</span></summary>
          <div class="fs-name-editor">
            <input v-model="naming" aria-label="文件名模板" maxlength="128" spellcheck="false" :disabled="!!resumeSession || choosingFolder || status==='running'"/>
            <button type="button" class="secondary-button" :disabled="!!resumeSession || choosingFolder || status==='running' || naming===defaultNaming" @click="naming=defaultNaming">恢复默认</button>
          </div>
          <p>{name} 源文件名 · {001} 补零序号 · {time} 起始时间。扩展名自动添加。</p>
          <p v-if="namePreview.error" role="alert" class="fs-analysis-warning">{{namePreview.error}}</p>
          <template v-else>
            <p v-if="namePreview.note">{{ namePreview.note }}</p>
            <div v-for="name in namePreview.names" :key="name" class="fs-name-sample">{{ name }}</div>
            <p>{{resumeSession?'续作将核验原目录和历史文件指纹。':'保存到目录时新建任务子目录，写入前检查重名。'}}</p>
          </template>
        </details>
        <section id="export-resume" v-if="file && info" class="fs-analysis"><WorkbenchCheckbox v-model="resumeEnabled" :disabled="status==='running'||!!resumeSession||!outputAvailable||(mode==='frames'&&(frameStrategy!=='interval'||deduplicate))">启用断点续作（额外读取完整源文件与输出文件，需要本地目录）</WorkbenchCheckbox><p v-if="resumeSession">已关联续作目录：{{resumeSession.folder.name}} <button type="button" class="secondary-button" :disabled="status==='running'" @click="resumeSession=null;resumeEnabled=false">新建任务</button></p></section>
        <section class="execution" v-if="file && info && reportCheck">
          <ExportCheck :key="mode+sampleKey" :sample="sampleAverage" :report="reportCheck" :busy="busyCheck" :folder="folderLabel"
            :frames="mode==='frames'&&frameStrategy!=='keyframes'?estimatedFrames:null"
            :reauth="access==='denied'||access==='prompt'" @authorize="confirmAccess" @jump="jumpCheck"/>
          <Teleport :to="actionTarget || 'body'" :disabled="!actionInToolbar">
            <button v-if="actionInToolbar && status!=='running'" class="fs-tool-button fs-check-link" type="button" aria-controls="export-check" @click="jumpCheck('check')">
              <AlertTriangle v-if="reportCheck.issues.length" :size="15"/>{{reportCheck.issues.length?reportCheck.issues.length+' 项需处理':'导出检查'}}
            </button>
            <button v-if="status !== 'running'" type="button" class="primary-button" :disabled="!canRun" :aria-busy="choosingFolder" @click="start()"><Play :size="16" fill="currentColor"/> {{ mode === 'split' ? '开始分割视频' : '开始提取图片' }} <ArrowRight :size="17"/></button>
          <button v-else type="button" class="cancel-button" @click="cancel"><PauseCircle :size="16"/> 取消任务</button></Teleport>
        </section>
        <div class="empty-action" v-else-if="file"><Info :size="16"/> {{ loading ? '正在读取媒体信息…' : '媒体尚未就绪，请检查文件格式。' }}</div>

        <section v-if="status !== 'idle'" class="result-section" aria-live="polite">
          <div class="step-head"><h2>任务结果</h2><span class="step-description">{{ status === 'running' ? '处理中' : status === 'done' ? '处理完毕' : '状态信息' }}</span></div>
          <div ref="statusCard" class="status-card" :class="{ success: status === 'done', failure: status === 'error' }"><div class="status-card-head"><div class="status-icon"><BadgeCheck v-if="status === 'done'" :size="19"/><AlertTriangle v-else-if="status === 'error'" :size="19"/><CircleHelp v-else-if="status === 'canceled'" :size="19"/><RotateCcw v-else :size="19" class="rotating"/></div><div class="status-details"><strong>{{ status === 'running' ? '正在处理' : status === 'done' ? '任务完成' : status === 'canceled' ? '任务已取消' : '处理失败' }}</strong><span>{{ progressLabel }}</span></div><div class="status-percent">{{ progressPercent }}%</div></div><div class="progress-track"><div class="progress-fill" :style="{ width: `${progressPercent}%` }"></div></div><p v-if="lastJobFolder" class="output-path">保存目录：{{ lastJobFolder }}</p><p v-if="jobElapsedMs > 0" class="output-path">后台处理耗时：{{ (jobElapsedMs / 1000).toFixed(1) }} 秒</p><p v-if="errorText" class="status-error">{{ errorText }}</p><button v-if="status === 'error' || status === 'canceled'" type="button" class="text-button" @click="retry">重新配置任务 <ArrowRight :size="14"/></button></div>
          <MediaResults :parts="parts" :frames="frames" @save="savePreview"/>
          <div v-if="status === 'done' && (exportReportJson || frames.length)" class="fs-result-tools">
            <button v-if="exportReportJson" type="button" class="fs-tool-button" @click="downloadManifest">
              <ArrowDownToLine :size="15"/> 导出处理报告 JSON
            </button>
            <button v-if="frames.length" type="button" class="fs-tool-button" :disabled="storyboardBusy"
              @click="downloadStoryboard">
              <ImageIcon :size="15"/> {{ storyboardBusy ? '正在生成分镜图…' : '生成分镜拼图（最多 12 张）' }}
            </button>
            <span v-if="reportNotice" class="fs-result-note">{{ reportNotice }}</span>
          </div>
          <p v-if="filteredCount" class="fs-analysis-disclaimer">已主动过滤 {{filteredCount}} 张相似或无明显场景变化的候选画面，不计为遗漏。</p>
          <p v-if="missedFrames.length" class="fs-analysis-warning">有 {{missedFrames.length}} 个时间点{{retriesMissedFrames?'重试后仍无画面':'未能解码出画面'}}，详见 JSON 报告：{{missedFrames.slice(0,10).map(t=>t.toFixed(3)+'s').join('、')}}</p>
          <p v-if="storyboardError" class="fs-analysis-warning">{{ storyboardError }}</p>

        </section>

        <div v-if="errorText && status === 'idle'" class="inline-error"><AlertTriangle :size="17"/><span>{{ errorText }}</span><button type="button" @click="errorText = ''" aria-label="关闭"><X :size="16"/></button></div>
        </div>

      </div>
    </SplitterPanel>
    <SplitterResizeHandle v-if="wideLayout&&inspectorOpen&&!showJobs&&mode!=='captions'&&!(mode==='split'&&videoTool==='container')" id="frameslice-inspector-handle" class="fs-reka-handle" aria-label="调整检查器宽度"/>
    <SplitterPanel v-if="wideLayout&&inspectorOpen&&!showJobs&&mode!=='captions'&&!(mode==='split'&&videoTool==='container')" id="frameslice-inspector" :order="3" size-unit="px" :default-size="rightWidth" :min-size="240" :max-size="400" as="aside" class="right-panel" aria-label="媒体检查器">
      <div class="right-panel-inner fs-inspector">
        <header class="fs-inspector-heading"><PanelRight :size="16"/><h2>检查器</h2></header>
        <section class="fs-inspector-section fs-inspector-source" :class="{'is-empty':!file}">
          <h3>源媒体</h3>
          <template v-if="file">
            <p class="fs-inspector-filename" :title="file.name">{{file.name}}</p>
            <dl>
              <div><dt>文件大小</dt><dd>{{humanBytes(file.size)}}</dd></div>
              <div><dt>时长</dt><dd>{{info ? humanTime(info.duration) : '读取中'}}</dd></div>
              <div v-if="info"><dt>画面尺寸</dt><dd>{{info.width}} × {{info.height}}</dd></div>
              <div v-if="info"><dt>视频编码</dt><dd>{{info.videoCodec}}</dd></div>
              <div v-if="info"><dt>音频编码</dt><dd>{{info.audioCodec || '无'}}</dd></div>
            </dl>
          </template>
          <p v-else class="fs-inspector-empty"><Film :size="14"/> 尚未导入媒体</p>
        </section>
        <div ref="settingsTarget" class="fs-settings-target"></div>
        <section v-if="info" class="fs-inspector-section fs-inspector-output">
          <h3>当前输出</h3>
          <dl>
            <div><dt>操作</dt><dd>{{mode==='split'?'无损分割':'抽帧'}}</dd></div>
            <div><dt>预计数量</dt><dd>{{reportCheck?.count??'—'}}</dd></div>
            <div><dt>目录</dt><dd>{{resumeSession?.folder.name || selectedFolderName || '未指定'}}</dd></div>
            <div v-if="mode==='split'"><dt>完整性校验</dt><dd>{{verificationLevel==='deep'?'逐包 CRC32':'快速校验'}}</dd></div>
            <div v-else><dt>格式</dt><dd>{{imageFormat.split('/')[1]?.toUpperCase()}}</dd></div>
          </dl>
          <p v-if="mode==='frames'&&frameStrategy!=='interval'" class="fs-inspector-empty">实际抽帧数量取决于所选策略与过滤结果。</p>
        </section>
        <section class="fs-inspector-section fs-inspector-task">
          <h3>任务状态</h3>
          <p class="fs-inspector-state"><span :class="['fs-state-dot',status]"/>{{status==='running'?'正在处理':status==='done'?'已完成':status==='error'?'处理失败':status==='canceled'?'已取消':loading?'读取媒体':info?'等待开始':'等待导入'}}</p>
          <template v-if="status==='running'"><WorkbenchProgress :value="progressPercent" label="当前任务进度"/><p>{{progressLabel}}</p></template>
          <p v-if="status==='error'" class="fs-danger">{{errorText}}</p>
        </section>
      </div>
    </SplitterPanel>
  </SplitterGroup>
</template>
