import assert from 'node:assert/strict'
import {readFile,mkdir} from 'node:fs/promises'
import {chromium} from 'playwright-core'

const buffer=Buffer.from(await readFile(new URL('../tests/fixtures/black-h264-aac.mp4.b64',import.meta.url),'utf8'),'base64')
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROME_PATH,args:['--no-sandbox']})
try{
  const page=await browser.newPage({viewport:{width:1440,height:940}})
  const errors=[]
  page.on('pageerror',err=>errors.push(err.message))
  page.setDefaultTimeout(9000)
  await page.goto(((process.env.APP_URL??'http://127.0.0.1:4173/FrameSlice/')+'?workbench')+'#tools')
  const dialog=page.getByRole('dialog',{name:'视频工具箱'})
  const opener=page.getByRole('button',{name:'打开视频工具箱'})
  const open=async()=>{if(!await dialog.isVisible())await opener.click();await dialog.waitFor()}
  const choose=async id=>{
    await open()
    const card=dialog.locator('[data-tool="'+id+'"]')
    const title=await card.locator('strong').innerText()
    await card.click()
    await dialog.waitFor({state:'hidden'})
    assert.equal(await page.locator('.fs-workspace-header h1').innerText(),title)
  }
  await dialog.waitFor()
  assert.equal(await dialog.locator('[data-tool]').count(),16)
  await mkdir('visual-regression',{recursive:true})
  await page.screenshot({path:'visual-regression/toolbox.png'})
  await dialog.getByRole('searchbox').fill('提取声音')
  assert.equal(await dialog.locator('[data-tool]').count(),1)
  await dialog.getByRole('button',{name:'关闭工具箱'}).focus()
  await page.keyboard.press('Escape')
  await dialog.waitFor({state:'hidden'})
  for(const width of [320,390,768,1440]){
    await page.setViewportSize({width,height:900})
    await open()
    assert.ok(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1))
    await dialog.getByRole('button',{name:'字幕',exact:true}).click()
    assert.equal(await dialog.locator('[data-tool]').count(),5)
    await dialog.getByRole('button',{name:'关闭工具箱'}).click()
  }
  await choose('audio')
  await page.locator('.ct-workspace input[type=file]').first().setInputFiles({name:'fixture.mp4',mimeType:'video/mp4',buffer})
  const selected=page.locator('.ct-track[aria-pressed=true]')
  await selected.first().waitFor()
  assert.equal(await selected.count(),1)
  assert.match(await selected.first().innerText(),/音频/)
  const consent=page.locator('.ct-ack').getByRole('checkbox')
  await consent.check()
  await choose('mute')
  assert.equal(await consent.isChecked(),false)
  assert.equal(await selected.count(),1)
  assert.match(await selected.first().innerText(),/视频/)
  await choose('subtitle')
  assert.equal(await selected.count(),0)
  await choose('merge')
  await page.getByRole('button',{name:'选择多个视频'}).waitFor()
  await choose('trim')
  await page.locator('.ct-workspace').getByRole('button',{name:'选择视频',exact:true}).waitFor()
  for(const id of ['remux','mux','frames','sheet','smart','info','keys','split','convert','proof','speech'])await choose(id)
  await page.locator('.caption-react-host').locator('.caption-action-toolbar').waitFor()
  assert.deepEqual(errors,[])
  console.log('16 toolbox destinations, search, filters, mobile, track defaults and captions passed')
}finally{await browser.close()}
