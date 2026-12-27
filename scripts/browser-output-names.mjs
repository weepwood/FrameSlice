import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

const buffer=Buffer.from(await readFile(new URL('../tests/fixtures/black-h264-aac.mp4.b64',import.meta.url),'utf8'),'base64')
const browser=await chromium.launch({executablePath:process.env.CHROME_PATH,headless:true,args:['--no-sandbox']})
try {
  for(const mode of ['split','frames','collision']){
    const page=await browser.newPage({viewport:mode==='collision'?{width:390,height:844}:{width:1440,height:900}})
    page.setDefaultTimeout(12000)
    await page.addInitScript(collision=>{
      Object.defineProperty(window,'showDirectoryPicker',{value:()=>navigator.storage.getDirectory()})
      if(!collision)return
      const original=FileSystemDirectoryHandle.prototype.getDirectoryHandle
      FileSystemDirectoryHandle.prototype.getDirectoryHandle=async function(...args){
        const folder=await original.apply(this,args)
        if(args[1]?.create){
          const file=await folder.getFileHandle('TEST_002.jpg',{create:true})
          const writer=await file.createWritable()
          await writer.write('keep')
          await writer.close()
        }
        return folder
      }
    },mode==='collision')
    await page.goto((process.env.APP_URL??'http://127.0.0.1:4173/FrameSlice/')+'?workbench')
    await page.locator('input[type=file]').first().setInputFiles({name:'fixture.mp4',mimeType:'video/mp4',buffer})
    await page.locator('.fs-names').waitFor()
    if(mode==='split'){
      await page.getByRole('button',{name:'预览分割计划'}).click()
      await page.getByText(/下列为媒体包估算/).waitFor()
    }else{
      await page.getByRole('button',{name:'定时抽帧'}).click()
      await page.getByRole('spinbutton',{name:'抽帧间隔秒数'}).fill('0.5')
    }
    await page.locator('.fs-names summary').click()
    const field=page.getByLabel('文件名模板')
    const start=page.getByRole('button',{name:mode==='split'?/开始分割视频/:/开始提取图片/})
    await field.fill('../bad')
    assert.ok(await start.isDisabled())
    if(mode!=='split'){
      await field.fill('repeat')
      assert.ok(await start.isDisabled())
    }
    await field.fill(mode==='collision'?'test_{001}':'{name}_{001}_{time}')
    const preview=await page.locator('.fs-name-sample').allTextContents()
    assert.ok(preview.length)
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1))
    if(mode==='frames'){
      for(const width of [1280,768,390,320,1440]){
        await page.setViewportSize({width,height:width===1280?720:900})
        await page.waitForFunction(()=>document.documentElement.scrollWidth<=innerWidth+1)
        await field.waitFor()
      }
      await page.getByRole('checkbox',{name:/启用断点续作/}).check()
    }
    await start.click()
    await page.locator('.status-card.success,.status-card.failure').waitFor({timeout:60000})
    const result=await page.locator('.status-card').innerText()
    const files=await page.evaluate(async()=>{
      const outputs=[]
      for await(const folder of (await navigator.storage.getDirectory()).values()){
        if(folder.kind!=='directory')continue
        for await(const entry of folder.values()){
          const f=await entry.getFile()
          outputs.push([f.name,f.name==='frameslice-report.json'?JSON.parse(await f.text()).outputs.map(o=>o.filename):f.size===4?await f.text():f.size])
        }
      }
      return outputs
    })
    if(mode==='collision'){
      assert.match(result,/同名/)
      assert.deepEqual(files,[['TEST_002.jpg','keep']])
    }else{
      assert.ok(await page.locator('.status-card.success').count(),result)
      const media=files.filter(([name])=>name!=='frameslice-report.json')
      assert.ok(media.every(([,size])=>size>0))
      const actual=media.map(([name])=>name).sort()
      assert.deepEqual(files.find(([name])=>name==='frameslice-report.json')?.[1].sort(),actual)
      assert.deepEqual(actual.length>6?[...actual.slice(0,3),'…',...actual.slice(-3)]:actual,preview)
    }
    if(mode==='frames'){
      const missing=preview[1]
      const readReport=async remove=>page.evaluate(async({remove,missing})=>{
        for await(const folder of (await navigator.storage.getDirectory()).values()){
          if(folder.kind!=='directory')continue
          if(remove)await folder.removeEntry(missing)
          else assertRestored(await (await folder.getFileHandle(missing)).getFile())
          return (await (await folder.getFileHandle('frameslice-report.json')).getFile()).lastModified
        }
        function assertRestored(f){if(!f.size)throw Error('missing frame')}
      },{remove,missing})
      const original=await readReport(true)
      await page.reload({waitUntil:'networkidle'})
      await page.getByRole('button',{name:'任务中心'}).click()
      const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.locator('.fs-job-center').getByRole('button',{name:'重新关联并重试'}).first().click()])
      await chooser.setFiles({name:'fixture.mp4',mimeType:'video/mp4',buffer})
      await page.getByText(/已关联续作目录/).waitFor()
      assert.equal(await field.inputValue(),'{name}_{001}_{time}')
      assert.ok(await field.isDisabled())
      await start.click()
      await page.locator('.status-card.success,.status-card.failure').waitFor()
      assert.ok(await page.locator('.status-card.success').count(),await page.locator('.status-card').innerText())
      assert.equal(await readReport(false),original)
    }
    console.log(mode,files.length,'OPFS naming verified')
    await page.close()
  }
}finally{await browser.close()}
