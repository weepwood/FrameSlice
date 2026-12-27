import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright-core'

const sample = async (name) => ({
  name: name + '.mp4',
  mimeType: 'video/mp4',
  buffer: Buffer.from(await readFile('tests/fixtures/' + name + '.mp4.b64', 'utf8'), 'base64'),
})
const av = await sample('black-h264-aac'),
  video = await sample('many-keyframes-h264')
const srt = {
  name: 'sample.srt',
  mimeType: 'text/plain',
  buffer: Buffer.from(
    '1\n00:00:00,000 --> 00:00:01,000\nFrameSlice\n\n2\n00:00:01,100 --> 00:00:02,000\n字幕\n',
  ),
}
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME_PATH,
  args: ['--no-sandbox'],
})
const page = await browser.newPage({ viewport: { width: 1440, height: 1180 } })
page.setDefaultTimeout(8000)
const errors = []
page.on('pageerror', (e) => errors.push(e.message))
const url = process.env.APP_URL ?? 'http://127.0.0.1:4173/FrameSlice/'
const $ = (s) => page.locator(s)
const click = (name) => page.getByRole('button', { name, exact: true }).click()
const snap = async (name) => {
  if (process.env.PAGES_SHOTS)
    await page.screenshot({ path: process.env.PAGES_SHOTS + '/' + name + '.png', fullPage: true })
}
async function settle() {
  await page.waitForFunction(() => !document.querySelector('.tb fieldset:disabled'))
  assert.equal(
    await $('.feedback .warning').count(),
    0,
    await $('.feedback')
      .allTextContents()
      .then((a) => a.join()),
  )
}
async function go(name) {
  console.log(name)
  await page.evaluate((id) => {
    location.hash = '/' + id
  }, name)
  await page.waitForFunction((id) => document.querySelector('.switch select')?.value === id, name)
  await settle()
}
async function load(f) {
  await $('.tb>input[type=file]').setInputFiles(f)
  await settle()
}
async function job(name) {
  await click(name)
  await settle()
  assert.match(await $('.feedback').innerText(), /已|完成|找到/)
}
async function download(name) {
  const [item] = await Promise.all([page.waitForEvent('download'), click(name)])
  const bytes = await readFile(await item.path())
  assert.ok(bytes.length)
  return bytes
}
try {
  await page.addInitScript(() =>
    Object.defineProperty(window, 'showDirectoryPicker', { value: () => navigator.storage.getDirectory() }),
  )
  await page.goto(url)
  await $('.all a').first().waitFor()
  assert.equal(await $('.all a').count(), 16)
  assert.ok(await $('.search input').evaluate((el) => el.clientWidth > 180))
  await snap('home')
  await page.setViewportSize({ width: 390, height: 844 })
  await click('切换主题')
  for (const id of await $('.all a').evaluateAll((links) => links.map((a) => a.hash.slice(2)))) {
    await go(id)
    assert.equal(
      await $('.tb').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true,
      id + ' mobile overflow',
    )
  }
  await click('切换主题')
  await $('.logo').click()
  await page.setViewportSize({ width: 1440, height: 1000 })
  await $('.search input').fill('提取声音')
  assert.equal(await $('.all a').count(), 1)
  await $('.search input').fill('')
  await $('.fast a[href="#/info"]').click()
  await load(video)
  assert.equal(JSON.parse(await download('下载信息 JSON')).video.width, 32)
  await go('keys')
  await job('开始分析')
  assert.ok(JSON.parse(await download('下载分析 JSON')).keyframeCount >= 50)
  await go('split')
  await $('.cols select').first().selectOption('time')
  await $('.cols input[type=number]').fill('15')
  await job('预览分割计划')
  assert.ok((await $('.cols .entry').count()) > 1)
  await $('.cols input[type=text],.cols input:not([type])').first().fill('same')
  await click('预览分割计划')
  await $('.feedback .warning').waitFor()
  assert.match(await $('.feedback').innerText(), /文件名重复/)
  assert.ok(await $('.wide').isDisabled())
  await $('.cols input:not([type])').fill('{name}_part_{001}')
  await job('预览分割计划')
  await snap('split')
  await job('选择目录并分割')
  await go('trim')
  await job('扫描安全切点')
  await $('.cols select').last().selectOption({ index: 5 })
  await job('保存片段')
  await go('merge')
  await $('fieldset input[type=file]').setInputFiles({ ...video, name: 'second.mp4' })
  await job('选择目录并合并')
  await go('frames')
  await $('.cols input[type=number]').nth(1).fill('3')
  await job('生成预览')
  await job('保存选中（3）')
  await job('全部导出到目录')
  await go('smart')
  await job('生成预览')
  assert.ok(await $('.thumbs img').count())
  await go('sheet')
  await job('生成拼图')
  assert.equal((await download('下载拼图'))[0], 255)
  await go('convert')
  await $('fieldset input[type=file]').setInputFiles(srt)
  assert.match((await download('下载字幕')).toString(), /WEBVTT/)
  await go('proof')
  await $('textarea').fill('修改成功')
  assert.match((await download('下载字幕')).toString(), /修改成功/)
  await go('audio')
  await load(av)
  for (const id of ['audio', 'mute', 'remux', 'mux', 'subtitle']) {
    if (id !== 'audio') await go(id)
    if (id === 'mux') await $('fieldset input[type=file]').setInputFiles(srt)
    if (id === 'remux') await $('fieldset select').selectOption('mkv')
    if (id === 'subtitle') {
      const base64 = await page.evaluate(async () => {
        for await (const [name, dir] of await navigator.storage.getDirectory()) {
          if (!name.startsWith('FrameSlice-mux-')) continue
          for await (const h of dir.values())
            return btoa(String.fromCharCode(...new Uint8Array(await (await h.getFile()).arrayBuffer())))
        }
      })
      await load({ name: 'subs.mkv', mimeType: 'video/x-matroska', buffer: Buffer.from(base64, 'base64') })
    }
    const exportButton = $('fieldset button.primary')
    assert.ok(await exportButton.isDisabled())
    await $('.cols .panel:last-child input[type=checkbox]').check()
    await job((await exportButton.innerText()).trim())
  }
  const outputs = await page.evaluate(async () => {
    const out = []
    for await (const [name, dir] of await navigator.storage.getDirectory()) {
      if (name.startsWith('FrameSlice-'))
        for await (const h of dir.values()) {
          const file = await h.getFile()
          out.push({
            name: file.name,
            size: file.size,
            text: file.name.endsWith('.vtt') ? await file.text() : '',
          })
        }
    }
    return out
  })
  assert.ok(outputs.length >= 15 && outputs.every((o) => o.size > 0))
  assert.ok(
    outputs.some(
      (o) =>
        o.text.includes('FrameSlice') &&
        o.text.includes('字幕') &&
        o.text.includes('00:00:01.100 --> 00:00:02.000'),
    ),
  )
  await go('speech')
  await load(av)
  await page.route('https://**/*', (r) => r.abort())
  const worker = page.waitForEvent('worker', (w) => w.url().includes('transcribe.worker'))
  await click('开始识别')
  await worker
  await click('取消')
  await settle()
  await $('.nav[href="#/jobs"]').click()
  await $('.panel .entry').first().waitFor()
  assert.deepEqual(errors, [])
  console.log('16 tools, files:', outputs.length)
} catch (e) {
  console.error(errors, (await $('body').innerText()).slice(-900))
  throw e
} finally {
  await browser.close()
}
