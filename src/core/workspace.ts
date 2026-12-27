import {mergeHistory} from './history-merge'
import { JobJournal } from './job-journal'
/** Framework-neutral shared runtime. Separate Vue/React bundles use the same per-page instance. */
export type JobType = 'inspect' | 'analyze' | 'split' | 'frames' | 'container-scan' | 'extract-tracks' | 'remux' | 'waveform' | 'transcribe' | 'burn'
export type JobPriority = 'normal'|'high'|'background'
export type JobStatus = 'queued' | 'running' | 'canceling' | 'completed' | 'partial' | 'failed' | 'canceled' | 'interrupted'
export interface JobError { code: 'aborted' | 'permission' | 'quota' | 'unsupported' | 'engine'; message: string }
export interface MediaAsset { id: string; name: string; bytes: number; lastModified: number; mime: string }
export type RetryParameters = {naming?:string} & ({mode:'split';maxBytes:number;maxSeconds?:number;manualCuts?:number[];verificationLevel:'quick'|'deep'} | {mode:'frames';interval:number;startTime:number;endTime:number;format:'image/jpeg'|'image/png'|'image/webp';width:0|1280|1920|3840;quality:number;strategy?:'interval'|'keyframes'|'sharpest'|'scene';deduplicate?:boolean;candidates?:number;minSharpness?:number;sceneThreshold?:number})
export interface RetrySpec { fingerprint:string; parameters:RetryParameters; resumeId?:string }
export interface MediaJob {
  id: string; type: JobType; asset: MediaAsset; status: JobStatus; progress: number; label: string
  createdAt: number; startedAt?: number; endedAt?: number; error?: JobError
  checkpoint?: { count: number; lastOutput: string; updatedAt: number }
  retry?: RetrySpec
  priority?:JobPriority
  owner?:string
}
export interface JobContext { progress(value: number, label?: string): void; checkpoint(output: string): void; partial(label:string):void }
const active = (status: JobStatus) => status === 'queued' || status === 'running' || status === 'canceling'
const abortError = () => new DOMException('任务已取消', 'AbortError')
function classify(error: unknown): JobError {
  const name = error instanceof Error ? error.name : ''
  return { code: name === 'AbortError' ? 'aborted' : name === 'NotAllowedError' || name === 'SecurityError' ? 'permission' : name === 'QuotaExceededError' ? 'quota' : name === 'NotSupportedError' ? 'unsupported' : 'engine', message: (error instanceof Error ? error.message : String(error)).slice(0, 600) }
}
interface StoragePort { getItem(key: string): string | null; setItem(key: string, value: string): void; removeItem(key: string): void }
const HISTORY_KEY = 'frameslice.jobs.v1'
export class WorkspaceRuntime {
  private assets = new WeakMap<File, MediaAsset>()
  private metadata = new WeakMap<File, Map<string, unknown>>()
  private jobs: MediaJob[] = []
  private listeners = new Set<(jobs: MediaJob[]) => void>()
  private queue: Array<{execute:()=>void;priority:JobPriority;queuedAt:number}> = []
  private running = false
  private journalTimestamp=0
  private journal?:JobJournal
  private owner=crypto.randomUUID()
  private owned=new Map<string,MediaJob>()
  private sent=new Map<string,string>()
  private removed:string[]=[]
  private channel?:BroadcastChannel
  private async refreshHistory(){
    const snap=await this.journal?.read();if(!snap)return
    if(snap.updatedAt<this.journalTimestamp)return
    this.journalTimestamp=snap.updatedAt
    const alive=new Set((typeof navigator!=='undefined'&&navigator.locks?await navigator.locks.query():{held:[]}).held?.map(l=>l.name)??[])
    const remote=(snap.jobs as MediaJob[]).filter(j=>j&&typeof j.id==='string'&&typeof j.asset?.name==='string').map(j=>active(j.status)&&!this.owned.has(j.id)&&(!j.owner||!alive.has('frameslice-runtime-'+j.owner))?{...j,status:'interrupted' as const,label:'任务所在标签页已关闭',endedAt:Date.now()}:j)
    // Local live jobs keep their original object identity and are never replaced by a remote copy.
    const local=[...this.owned.values()].filter(j=>active(j.status)||this.sent.get(j.id)!==JSON.stringify(j))
    const prior=remote.filter(j=>!this.owned.has(j.id)||!local.some(x=>x.id===j.id))
    this.jobs=mergeHistory(prior,local,this.removed);this.pruneOwned();this.publish()
  }
  constructor(private storage?: StoragePort, journal?:JobJournal) {
    this.journal=journal
    try {
      this.journalTimestamp=journal?0:Number(storage?.getItem(HISTORY_KEY+'.timestamp')??0)||0
      const saved: unknown = JSON.parse(storage?.getItem(HISTORY_KEY) ?? '[]')
      if (Array.isArray(saved)) this.jobs = saved.filter(j => j && typeof j.id === 'string' && typeof j.asset?.name === 'string' && typeof j.status === 'string').slice(0, 100).map(j => active(j.status) ? {...j, status:'interrupted', endedAt:Date.now(), label:'上次页面关闭时任务未完成'} : j)
    } catch { /* storage is optional */ }
    if(journal){
      if(typeof navigator!=='undefined'&&navigator.locks)void navigator.locks.request('frameslice-runtime-'+this.owner,()=>new Promise<void>(()=>{})).catch(()=>{})
      if(typeof BroadcastChannel!=='undefined'){this.channel=new BroadcastChannel('frameslice-history-v2');this.channel.onmessage=()=>void this.refreshHistory().catch(()=>{})}
      // Legacy localStorage remains a fallback; hydrate from the journal without overwriting foreign jobs.
      void journal.read().then(s=>{if(s)return this.refreshHistory();const legacy=this.snapshot();return journal.write({updatedAt:Date.now(),jobs:legacy})}).catch(()=>{})
    }
  }
  asset(file: File): MediaAsset {
    let item = this.assets.get(file)
    if (!item) {
      item = {id:crypto.randomUUID(), name:file.name, bytes:file.size, lastModified:file.lastModified, mime:file.type}
      this.assets.set(file,item)
    }
    return {...item}
  }
  cached<T>(file: File, key: string): T | undefined { return this.metadata.get(file)?.get(key) as T | undefined }
  cache<T>(file: File, key: string, value: T): void {
    let map = this.metadata.get(file)
    if (!map) { map = new Map(); this.metadata.set(file,map) }
    map.set(key,value)
  }
  snapshot(): MediaJob[] { return this.jobs.map(job => ({...job, asset:{...job.asset}, error:job.error&&{...job.error}, checkpoint:job.checkpoint&&{...job.checkpoint},retry:job.retry&&{fingerprint:job.retry.fingerprint,resumeId:job.retry.resumeId,parameters:{...job.retry.parameters}}})) }
  subscribe(fn: (jobs: MediaJob[]) => void): () => void {
    this.listeners.add(fn); fn(this.snapshot())
    return () => { this.listeners.delete(fn) }
  }
  hasActive(): boolean { return [...this.owned.values()].some(job => active(job.status)) }
  clearHistory(): void {const deleted=this.jobs.filter(j=>!active(j.status)).map(j=>j.id);this.removed.push(...deleted);for(const id of deleted){this.owned.delete(id);this.sent.delete(id)}this.jobs=this.jobs.filter(j=>active(j.status));this.publish(true)}
  /** Resume checkpoints referenced only by finished jobs; active jobs and `keep` (batch journal, loaded session) stay. */
  clearableResumeIds(keep:string[] = []):string[] {const held=new Set([...keep,...this.jobs.filter(j=>active(j.status)).map(j=>j.retry?.resumeId)]);return [...new Set(this.jobs.filter(j=>!active(j.status)).map(j=>j.retry?.resumeId).filter((id):id is string=>!!id&&!held.has(id)))]}
  private pruneOwned():void {const kept=new Set(this.jobs.map(j=>j.id));for(const [id,j] of this.owned)if(!active(j.status)&&!kept.has(id)){this.owned.delete(id);this.sent.delete(id)}}
  private persist(): void {
    this.journalTimestamp=Math.max(Date.now(),this.journalTimestamp+1)
    const jobs=this.snapshot(),updates=jobs.filter(j=>this.owned.has(j.id)&&this.sent.get(j.id)!==JSON.stringify(this.owned.get(j.id))),deleted=this.removed.splice(0)
    // Keep synchronous localStorage fallback for immediate reload and older clients.
    try {const latest=JSON.parse(this.storage?.getItem(HISTORY_KEY)??'[]') as MediaJob[];const merged=mergeHistory(latest,updates,deleted);this.storage?.setItem(HISTORY_KEY,JSON.stringify(merged));this.storage?.setItem(HISTORY_KEY+'.timestamp',String(this.journalTimestamp)) } catch { /* no media bytes or handles persisted */ }
    for(const j of updates)this.sent.set(j.id,JSON.stringify(this.owned.get(j.id)))
    if(this.journal)void this.journal.write({updatedAt:this.journalTimestamp,jobs:updates},deleted).then(()=>this.channel?.postMessage('changed')).catch(()=>{for(const j of updates)this.sent.delete(j.id);this.removed.push(...deleted)})
    this.pruneOwned()
  }
  private publish(persist = false): void {
    if (persist) this.persist()
    const jobs = this.snapshot()
    for (const fn of this.listeners) { try { fn(jobs) } catch { /* view errors cannot break execution */ } }
  }
  private drain(): void {
    if (this.running) return
    const rank=(item:typeof this.queue[number])=>Math.min(2,({background:0,normal:1,high:2}[item.priority])+Math.floor((Date.now()-item.queuedAt)/30000))
    let next=0;for(let i=1;i<this.queue.length;i++)if(rank(this.queue[i])>rank(this.queue[next]))next=i
    this.queue.splice(next,1)[0]?.execute()
  }
  run<T>(type: JobType, file: File, signal: AbortSignal, work: (ctx: JobContext) => Promise<T>, retry?:RetrySpec, priority:JobPriority='normal'): Promise<T> {
    if (signal.aborted) return Promise.reject(abortError())
    const job: MediaJob = {id:crypto.randomUUID(),type,asset:this.asset(file),status:'queued',progress:0,label:'等待资源',createdAt:Date.now(),retry,priority,owner:this.owner}
    this.owned.set(job.id,job)
    this.jobs.unshift(job)
    this.jobs = [...this.jobs.filter(j => active(j.status)), ...this.jobs.filter(j => !active(j.status)).slice(0,100)]
    return new Promise<T>((resolve,reject) => {
      let lastUpdate = 0, lastSave = 0, partialLabel = ''
      const finish = (status: JobStatus, error?: unknown) => {
        job.status=status;job.endedAt=Date.now();job.label=status==='partial'?partialLabel:status==='completed'?'已完成':status==='canceled'?'已取消':'处理失败'
        if(status==='completed'||status==='partial')job.progress=1
        if(error!==undefined)job.error=classify(error)
        signal.removeEventListener('abort',onAbort);this.publish(true)
      }
      const onAbort = () => {
        if(job.status==='queued'){
          this.queue=this.queue.filter(item=>item.execute!==execute);finish('canceled',abortError());reject(abortError());this.drain()
        } else if(job.status==='running'){job.status='canceling';job.label='正在取消';this.publish(true)}
      }
      const ctx: JobContext = {
        progress: (value,label) => {
          if(job.status!=='running'||!Number.isFinite(value))return
          job.progress=Math.max(job.progress,Math.max(0,Math.min(1,value)));if(label)job.label=label
          if(Date.now()-lastUpdate>=150){lastUpdate=Date.now();this.publish(Date.now()-lastSave>=1000);if(Date.now()-lastSave>=1000)lastSave=Date.now()}
        },
        partial:label=>{partialLabel=label},
        checkpoint: output => {
          if(job.status!=='running'&&job.status!=='canceling')return
          job.checkpoint={count:(job.checkpoint?.count??0)+1,lastOutput:output.slice(0,512),updatedAt:Date.now()}
          if(Date.now()-lastSave>=1000){lastSave=Date.now();this.publish(true)}
        }
      }
      const execute = () => {
        if(signal.aborted){finish('canceled',abortError());reject(abortError());this.drain();return}
        this.running=true;job.status='running';job.startedAt=Date.now();job.label='正在处理';this.publish(true)
        void (async()=>{
          try {
            const value=await work(ctx)
            if(signal.aborted)throw abortError()
            finish(partialLabel?'partial':'completed');resolve(value)
          } catch(error) {
            const canceled=signal.aborted||(error instanceof Error&&error.name==='AbortError')
            finish(canceled?'canceled':'failed',canceled?abortError():error);reject(canceled?abortError():error)
          } finally {this.running=false;this.drain()}
        })()
      }
      signal.addEventListener('abort',onAbort,{once:true})
      this.queue.push({execute,priority,queuedAt:Date.now()});this.publish(true);this.drain()
    })
  }
}
const globalKey = Symbol.for('frameslice.workspace.v1')
const scope = globalThis as typeof globalThis & { [globalKey]?: WorkspaceRuntime }
function storage(): StoragePort | undefined { try { return typeof window !== 'undefined' ? window.localStorage : undefined } catch { return undefined } }
export const workspace = scope[globalKey] ??= new WorkspaceRuntime(storage(),typeof window!=='undefined'&&typeof indexedDB!=='undefined'?new JobJournal(indexedDB):undefined)
