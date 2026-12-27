import assert from 'node:assert/strict'
import {readFile} from 'node:fs/promises'
import {chromium} from 'playwright-core'

const buffer=Buffer.from(await readFile(new URL('../tests/fixtures/black-h264-aac.mp4.b64',import.meta.url),'utf8'),'base64')
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH,args:['--no-sandbox']})
try{
  const page=await browser.newPage({viewport:{width:1440,height:900}})
  page.setDefaultTimeout(10000)
  await page.addInitScript(()=>{
    window.requests=0
    window.access='granted'
    window.picks=0
    Object.defineProperty(window,'showDirectoryPicker',{value:async()=>{
      window.picks++
      const folder=await (await navigator.storage.getDirectory()).getDirectoryHandle('exports',{create:true})
      folder.queryPermission=async()=>window.access
      folder.requestPermission=async()=>{window.requests++;return window.access='granted'}
      return folder
    }})
  })
  await page.goto((process.env.APP_URL??'http://127.0.0.1:4173/FrameSlice/')+'?workbench')
  await page.locator('input[type=file]').first().setInputFiles({name:'test.mp4',mimeType:'video/mp4',buffer})
  const panel=page.locator('#export-check')
  const button=name=>page.getByRole('button',{name,exact:true})
  await panel.getByText('未发现阻塞项').waitFor()
  await button('导出检查').click()
  assert.equal(await page.evaluate(()=>document.activeElement.id),'export-check')
  await button('预览分割计划').click()
  await panel.getByText(/已规划/).waitFor()
  assert.equal(await page.evaluate(()=>window.picks),0)
  await button('定时抽帧').click()
  await panel.locator('summary').click()
  await panel.getByLabel('平均每张大小 KB').fill('150')
  await panel.getByText(/张约 150 KB/).waitFor()
  await page.locator('.fs-names summary').click()
  await page.getByLabel('文件名模板').fill('a/b')
  await page.locator('.fs-names summary').click()
  assert.ok(await page.getByRole('button',{name:/开始提取图片/}).isDisabled())
  await panel.getByRole('button',{name:'修改模板'}).click()
  assert.equal(await page.evaluate(()=>document.activeElement.getAttribute('aria-label')),'文件名模板')
  await page.locator('.fs-names button').click()
  await page.getByRole('button',{name:/仅生成预览/}).click()
  await page.locator('.status-card.success').waitFor()
  await panel.getByText(/按预览样本平均/).waitFor()
  assert.equal(await page.evaluate(()=>window.picks),0)
  await button('选择目录').click()
  await panel.getByText(/可读写/).waitFor()
  await button('隐藏检查器').click()
  await page.evaluate(()=>{window.access='denied';window.dispatchEvent(new Event('focus'))})
  await panel.getByText(/目录读写权限已失效/).waitFor()
  assert.equal(await page.evaluate(()=>window.requests),0)
  assert.ok(await page.getByRole('button',{name:/开始提取图片/}).isDisabled())
  await panel.getByRole('button',{name:'保存位置'}).click()
  await page.locator('.right-panel #export-folder').waitFor()
  assert.equal(await page.evaluate(()=>document.activeElement.textContent.trim()),'更换目录')
  for(const width of [1440,1280,1100,1024,768,390,320]){
    await page.setViewportSize({width,height:800})
    await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))))
    const overflow=await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('#export-check,.fs-workspace-header')].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className))
    assert.deepEqual(overflow,[],'overflow at '+width+': '+overflow.join(','))
  }
  await panel.getByRole('button',{name:'重新授权'}).click()
  await panel.getByText(/可读写/).waitFor()
  assert.equal(await page.evaluate(()=>window.requests),1)
  assert.ok(await page.getByRole('button',{name:/开始提取图片/}).isEnabled())
  console.log('Preflight passed: plan, estimate, template focus, simulated permission changes, 320–1440 px')
}finally{await browser.close()}
