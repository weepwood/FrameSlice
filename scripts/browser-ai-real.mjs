import {selectOption} from './select-option.mjs'
/** Opt-in real inference + actual FFmpeg WASM burn on production-built app. */
import {chromium} from 'playwright-core'
import {writeFile,stat} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
const media=process.argv[2],font=process.argv[3],reportPath=process.argv[4]||'browser-ai-report.json'
if(!media||!process.env.CHROME_PATH)throw Error('Usage: CHROME_PATH=... node scripts/browser-ai-real.mjs speech.mp4 font.ttf [report.json]')
const report={kind:'real-whisper-and-ffmpeg',startedAt:new Date().toISOString(),status:'failed',errors:[],network:[],phases:{}}
let browser
try{
 browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true,args:['--no-sandbox']})
 const page=await browser.newPage({acceptDownloads:true})
 page.on('dialog',d=>void d.accept())
 page.on('pageerror',e=>report.errors.push(e.message))
 page.on('requestfailed',r=>report.network.push({host:new URL(r.url()).hostname,error:r.failure()?.errorText}))
 await page.goto((process.env.APP_URL??'http://127.0.0.1:4173/FrameSlice/')+'?workbench',{waitUntil:'networkidle'})
 await page.getByRole('button',{name:'字幕工作台'}).click()
 const panel=page.locator('.caption-react-host')
 await panel.locator('.caption-action-toolbar').waitFor({timeout:30000})
 await panel.locator('input[accept^="video/*"]').setInputFiles(media)
 await panel.locator('video').evaluate(v=>v.readyState>=1?Promise.resolve():new Promise((resolve,reject)=>{v.addEventListener('loadedmetadata',resolve,{once:true});v.addEventListener('error',reject,{once:true})}))
 await panel.getByRole('tab',{name:'转录'}).click();await selectOption(page,'识别模型','Tiny · 仅英语 (~40 MB)',panel)
 await selectOption(page,'计算后端','CPU / WASM',panel)
 async function infer(){
  await panel.getByRole('tab',{name:'转录'}).click()
  const start=Date.now()
  await panel.getByRole('button',{name:/开始自动转录|重新生成字幕/}).click()
  if(await panel.getByRole('tab',{name:'转录',exact:true}).getAttribute('aria-selected')!=='true')throw Error('Starting transcription unexpectedly hid its progress panel')
  await panel.locator('.transcribe-panel .task-status.done,.transcribe-panel .task-status.failed').waitFor({timeout:600000})
  if(await panel.locator('.transcribe-panel .task-status.failed').count())throw Error(await panel.locator('.transcribe-panel .task-status.failed').innerText())
  await panel.getByRole('tab',{name:'字幕'}).click()
  const text=(await panel.locator('.cue-row textarea').evaluateAll(nodes=>nodes.map(n=>n.value))).join(' ')
  if(!/hello|world|frameslice/i.test(text))throw Error('真实推理未生成预期测试词：'+text)
  return {elapsedMs:Date.now()-start,text}
 }
 report.phases.whisper=await infer()
 report.cache=await page.evaluate(async()=>{const entries=[];for(const name of await caches.keys()){const c=await caches.open(name);entries.push({name,count:(await c.keys()).length})}return entries})
 if(!report.cache.some(c=>c.count>0))throw Error('未检测到模型资源缓存')
 report.phases.cachedInference=await infer()
 await panel.getByRole('tab',{name:'导出'}).click()
 if(font)await panel.locator('input[accept=".ttf,.otf"]').setInputFiles(font)
 const start=Date.now()
 const [download]=await Promise.all([page.waitForEvent('download',{timeout:600000}),panel.getByRole('button',{name:'生成带字幕 MP4'}).click()])
 const output=await download.path(),size=(await stat(output)).size
 if(size<1000)throw Error('烧录输出无效')
 const probe=JSON.parse(execFileSync('ffprobe',['-v','error','-show_streams','-show_format','-of','json',output],{encoding:'utf8'}))
 if(!probe.streams.some(s=>s.codec_type==='video')||Number(probe.format.duration)<=0)throw Error('烧录输出无法读取')
 report.phases.burn={elapsedMs:Date.now()-start,bytes:size,duration:Number(probe.format.duration),videoCodec:probe.streams.find(s=>s.codec_type==='video').codec_name}
 // Verify actual frames can be decoded, not only container metadata.
 execFileSync('ffmpeg',['-v','error','-i',output,'-f','null','-'],{stdio:'pipe'})
 // Verify cleanup against actual downloaded model resources, not just synthetic fixtures.
 const modelEntries=()=>page.evaluate(async()=>{const entries=[];for(const name of await caches.keys()){const c=await caches.open(name);for(const request of await c.keys()){const u=new URL(request.url);if(u.hostname==='huggingface.co'&&u.pathname.startsWith('/onnx-community/whisper-tiny.en/resolve/'))entries.push({cache:name,path:u.pathname})}}return entries})
 const before=await modelEntries();report.phases.modelCleanup={before};if(!before.length)throw Error('Downloaded Whisper resources not found at expected model URL; inspect actual cache layout')
 await page.getByRole('button',{name:'任务中心',exact:true}).click()
 await page.getByRole('button',{name:'清除模型缓存'}).click()
 await page.getByRole('dialog').getByRole('button',{name:'确认清理'}).click()
 await page.getByText(/已清除 \d+ 项模型缓存/).waitFor()
 const after=await modelEntries();report.phases.modelCleanup={before,after};if(after.length)throw Error('Actual downloaded Whisper cache was not cleared')
 report.status='passed'
}catch(e){report.errors.push(String(e));process.exitCode=1}
finally{await browser?.close();await writeFile(reportPath,JSON.stringify(report,null,2));console.log(JSON.stringify(report,null,2))}
