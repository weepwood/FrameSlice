import {selectOption,themeOption} from './select-option.mjs'
import {chromium} from 'playwright-core'
import {readFile,mkdtemp,writeFile,rm,mkdir} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
const dir=await mkdtemp(join(tmpdir(),'frameslice-resume-')),file=join(dir,'fixture.mp4')
await writeFile(file,Buffer.from((await readFile(new URL('../tests/fixtures/black-h264-aac.mp4.b64',import.meta.url),'utf8')).trim(),'base64'))
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true,args:['--no-sandbox']})
try{
 const context=await browser.newContext({acceptDownloads:true,viewport:{width:1440,height:900}})
 const page=await context.newPage()
 await page.addInitScript(()=>Object.defineProperty(window,'showDirectoryPicker',{configurable:true,value:()=>navigator.storage.getDirectory()}))
 await page.goto((process.env.APP_URL??'http://127.0.0.1:4173/FrameSlice/')+'?workbench')
 await page.locator('input[type=file]').first().setInputFiles(file)
 await page.locator('.file-codec').waitFor()
 await page.getByRole('button',{name:'定时抽帧'}).click()
 await page.getByRole('spinbutton',{name:'抽帧间隔秒数'}).fill('0.5')
 const exportIds=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('frameslice.jobs.v1')||'[]').filter(j=>j.type==='frames').map(j=>j.id).sort().join(','))
 const jobsBeforeCancel=await exportIds()
 // A canceled picker must leave the workbench idle, even for preview-sized jobs.
 await page.evaluate(()=>{
   const original=window.showDirectoryPicker
   Object.defineProperty(window,'showDirectoryPicker',{configurable:true,value:async()=>{
     Object.defineProperty(window,'showDirectoryPicker',{configurable:true,value:original})
     window.pickerCanceled=true
     throw new DOMException('Canceled','AbortError')
   }})
 })
 await page.getByRole('button',{name:/开始提取图片/}).click()
 await page.waitForFunction(()=>window.pickerCanceled)
 await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))
 if(await page.locator('.cancel-button:visible,.status-card.success:visible,.status-card.failure:visible').count() ||
   (await exportIds())!==jobsBeforeCancel)throw Error('canceled picker created a task')
 await page.getByRole('checkbox',{name:/启用断点续作/}).check()
 // Hold the actual OPFS creation long enough to navigate while the task is running.
 await page.evaluate(()=>{
   const proto=FileSystemDirectoryHandle.prototype, original=proto.getDirectoryHandle
   proto.getDirectoryHandle=async function(...args){
     proto.getDirectoryHandle=original
     await new Promise(resolve=>{window.releaseFolder=resolve})
     return original.apply(this,args)
   }
 })
 await page.getByRole('button',{name:/开始提取图片/}).click()
 await page.waitForFunction(()=>!!window.releaseFolder)
 const nav=page.getByRole('navigation',{name:'工具导航'})
 await nav.getByRole('button',{name:'任务中心'}).click()
 if(!await nav.getByRole('button',{name:'视频分割'}).isDisabled())throw Error('unrelated tool unlocked during export')
 await nav.getByRole('button',{name:'定时抽帧'}).click()
 await page.getByRole('button',{name:'取消任务',exact:true}).waitFor()
 await page.evaluate(()=>window.releaseFolder())
 async function done(){try{await page.locator('.status-card.success').waitFor({timeout:60000})}catch(e){const failure=page.locator('.status-card.failure');throw Error('未观察到新任务成功状态：'+(await failure.count()?await failure.innerText():String(e)))}}
 await done()
 const before=await page.evaluate(async()=>{const root=await navigator.storage.getDirectory();const items=[];for await(const [dir,h] of root.entries())if(h.kind==='directory')for await(const [name,child] of h.entries())if(child.kind==='file'&&name.endsWith('.jpg')){const f=await child.getFile();items.push({dir,name,bytes:f.size,mtime:f.lastModified})}return items})
 if(before.length<2)throw Error('fixture did not produce multiple frames')
 await page.evaluate(async item=>{const root=await navigator.storage.getDirectory();const folder=await root.getDirectoryHandle(item.dir);await folder.removeEntry(item.name)},before[0])
 await page.reload({waitUntil:'networkidle'})
 await page.getByRole('button',{name:'任务中心'}).click()
 const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('.fs-job-center').getByRole('button',{name:'重新关联并重试'}).first().click()])
 await chooser.setFiles(file)
 await page.getByText(/已关联续作目录/).waitFor({timeout:30000})
 await page.getByRole('button',{name:/开始提取图片/}).click()
 await done()
 const after=await page.evaluate(async dir=>{const root=await navigator.storage.getDirectory(),folder=await root.getDirectoryHandle(dir),items=[];for await(const [name,h] of folder.entries())if(h.kind==='file'&&name.endsWith('.jpg')){const f=await h.getFile();items.push({name,bytes:f.size,mtime:f.lastModified})}return items},before[0].dir)
 if(after.length!==before.length||!before.slice(1).every(item=>after.some(x=>x.name===item.name&&x.bytes===item.bytes&&x.mtime===item.mtime)))throw Error('resume did not preserve verified existing frames')
 console.log('Real OPFS reload/resume regenerated missing frame and preserved verified outputs')
 const sessionId=await page.evaluate(()=>JSON.parse(localStorage.getItem('frameslice.jobs.v1')??'[]').find(j=>j.retry?.resumeId)?.retry.resumeId)
 if(!sessionId)throw Error('missing resume session id')
 await page.getByRole('button',{name:'任务中心'}).click()
 const [relink]=await Promise.all([page.waitForEvent('filechooser'),page.locator('.fs-job-center').getByRole('button',{name:'重新关联并重试'}).first().click()]);await relink.setFiles(file)
 await page.getByText(/已关联续作目录/).waitFor({timeout:30000})
 const tab=await page.context().newPage();await tab.goto(page.url())
 await tab.evaluate(id=>new Promise((resolve,reject)=>{void navigator.locks.request('frameslice-resume-'+id,async lock=>{if(!lock){reject(Error('lock unavailable'));return}resolve(true);await new Promise(r=>{globalThis.releaseTestLock=r})}).catch(reject)}),sessionId)
 await page.getByRole('button',{name:/开始提取图片/}).click()
 await page.locator('.status-card.failure').waitFor({timeout:30000})
 if(!(await page.locator('.status-card.failure').innerText()).includes('另一个标签页'))throw Error('cross-tab lock was not enforced')
 await tab.evaluate(()=>globalThis.releaseTestLock());await tab.close()
 const damaged=before[0]
 const original=await page.evaluate(async item=>{const root=await navigator.storage.getDirectory(),folder=await root.getDirectoryHandle(item.dir),h=await folder.getFileHandle(item.name),bytes=new Uint8Array(await (await h.getFile()).arrayBuffer());const changed=bytes.slice();changed[Math.floor(changed.length/2)]^=1;const w=await h.createWritable();await w.write(changed);await w.close();return Array.from(bytes)},damaged)
 await page.getByRole('button',{name:/开始提取图片/}).click()
 await page.waitForFunction(()=>document.querySelector('.status-card.failure')?.textContent?.includes('历史文件缺少可信检查点或内容已改变'),{},{timeout:30000})
 await page.evaluate(async ({item,bytes})=>{const root=await navigator.storage.getDirectory(),folder=await root.getDirectoryHandle(item.dir),h=await folder.getFileHandle(item.name),f=await h.getFile(),changed=new Uint8Array(await f.arrayBuffer());if(changed[Math.floor(changed.length/2)]===(bytes[Math.floor(bytes.length/2)]))throw Error('damaged output was silently overwritten');const w=await h.createWritable();await w.write(new Uint8Array(bytes));await w.close()},{item:damaged,bytes:original})
 await page.getByRole('button',{name:/开始提取图片/}).click();await done()
 console.log('Cross-tab lock and same-size output corruption refusal verified')
 await page.getByRole('button',{name:'新建任务'}).count() // optional session was cleared on successful completion
 await page.getByRole('checkbox',{name:/启用断点续作/}).uncheck()
 await page.getByRole('combobox',{name:'抽帧策略'}).click();await page.getByRole('option',{name:'最清晰帧'}).click()
 await page.getByRole('button',{name:/开始提取图片/}).click();await done()
 await page.locator('.frame-tile img').first().waitFor({timeout:60000})
 await page.locator('.frame-caption small').first().waitFor({timeout:60000})
 await page.getByRole('button',{name:'生成缩略图'}).click()
 await page.locator('.fs-timeline-thumbs img').first().waitFor({timeout:30000})
 await page.getByRole('slider',{name:'时间轴缩放'}).fill('2')
 await page.getByRole('button',{name:'任务中心'}).click()
 await page.locator('.fs-job-center').getByRole('searchbox',{name:'搜索任务'}).fill('fixture')
 await page.locator('.fs-center-job').first().waitFor()
 await themeOption(page,'dark')
 const bg=await page.locator('html').evaluate(el=>getComputedStyle(el).getPropertyValue('--fs-bg').trim())
 if(bg!=='#141414')throw Error('dark semantic token mismatch')
 console.log('Smart frames, thumbnails, task center and dark token verified')
 const screenshots=process.env.VISUAL_DIR||'visual-regression';await mkdir(screenshots,{recursive:true})
 for(const theme of ['light','dark']){await themeOption(page,theme);await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:join(screenshots,'jobs-'+theme+'.png'),fullPage:true,animations:'disabled'})}
 await page.getByRole('button',{name:'定时抽帧'}).click()
 const slider=page.getByRole('slider',{name:'截图质量'});await slider.focus();const quality=Number(await slider.getAttribute('aria-valuenow'));await slider.press('ArrowLeft');await page.waitForFunction(q=>Number(document.querySelector('[aria-label="截图质量"]').getAttribute('aria-valuenow'))<q,quality);await slider.press('ArrowRight')
 const separator=page.getByRole('separator',{name:'调整资源栏宽度'});const initial=(await page.locator('.sidebar').boundingBox()).width;await separator.focus();await separator.press('ArrowRight');await page.waitForFunction(w=>document.querySelector('.sidebar').getBoundingClientRect().width>w+.5,initial,{timeout:10000});const resized=(await page.locator('.sidebar').boundingBox()).width;if(resized>321)throw Error('resource panel exceeded maximum');await page.getByRole('button',{name:'隐藏检查器'}).click();await page.locator('.right-panel').waitFor({state:'detached'});await page.getByRole('button',{name:'显示检查器'}).click();await page.locator('.right-panel').waitFor({state:'visible'})
 for(const theme of ['light','dark']){await themeOption(page,theme);await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:join(screenshots,'frames-'+theme+'.png'),fullPage:true,animations:'disabled'})}
 await page.getByRole('button',{name:/字幕工作台/}).click();await page.locator('.caption-react-host').locator('.caption-action-toolbar').waitFor({timeout:30000});const captionSurface=await page.locator('.caption-react-host').locator('.surface').first().evaluate(el=>getComputedStyle(el).backgroundColor);if(captionSurface==='rgb(255, 255, 255)')throw Error('dark caption surface still white');const caption=page.locator('.caption-react-host');if(await caption.locator('.media-info').count())throw Error('empty media strip should be hidden');await caption.locator('input[accept^="video/"]').setInputFiles(file);const strip=await caption.locator('.media-info').evaluate(el=>getComputedStyle(el).backgroundColor);if(strip!=='rgb(41, 41, 41)')throw Error('dark caption media strip mismatch '+strip);await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:join(screenshots,'captions-dark.png'),fullPage:true,animations:'disabled'})
 await page.setViewportSize({width:390,height:844});await page.getByRole('button',{name:'定时抽帧'}).click();await page.waitForFunction(()=>document.documentElement.scrollWidth<=window.innerWidth+1);const sidebar=await page.locator('.sidebar').boundingBox();if(sidebar.height>470)throw Error('mobile navigation consumes excessive height '+sidebar.height);await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:join(screenshots,'frames-mobile.png'),fullPage:true,animations:'disabled'})
}finally{await browser.close();await rm(dir,{recursive:true,force:true})}
