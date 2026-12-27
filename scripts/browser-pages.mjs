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
    Object.defineProperty(window, 'showDirectoryPicker', {
      value: () => {
        if (window.cancelNextPicker) {
          window.cancelNextPicker = false
          throw new DOMException('cancel', 'AbortError')
        }
        return navigator.storage.getDirectory()
      },
    }),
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
  assert.equal(await $('.distribution span').count(), 32)
  assert.match(await $('.distribution + .stat').innerText(), /56 个关键帧/)
  await go('split')
  await click('按目标时长')
  await $('details summary').click()
  await $('.cols input[type=number]').fill('15')
  await job('预览分割计划')
  assert.ok((await $('.cols .entry').count()) > 1)
  await $('.cols input[type=text],.cols input:not([type])').first().fill('same')
  await click('预览分割计划')
  await $('.feedback .warning').waitFor()
  assert.match(await $('.feedback').innerText(), /文件名重复/)
  assert.ok(await $('.primary.wide').isDisabled())
  await $('.cols input:not([type])').fill('{name}_part_{001}')
  await job('预览分割计划')
  await snap('split')
  await page.evaluate(() => (window.cancelNextPicker = true))
  await click('选择目录并分割')
  await settle()
  assert.match(await $('.feedback').innerText(), /取消/)
  await click('选择目录')
  await job('开始分割')
  await go('trim')
  await job('扫描安全切点')
  await $('.cols select').last().selectOption({ index: 5 })
  await job('保存片段')
  assert.match(await $('.cols .panel').last().innerText(), /5.000 秒/)
  await go('merge')
  await $('fieldset input[type=file]').setInputFiles({ ...video, name: 'second.mp4' })
  await settle()
  await page.getByRole('button', { name: '上移' }).nth(1).click()
  assert.match(await $('.cols .entry').first().innerText(), /second/)
  await click('恢复原顺序')
  assert.match(await $('.cols .entry').first().innerText(), /many-keyframes/)
  await job('选择目录并合并')
  await go('frames')
  await job('生成预览')
  assert.equal(await $('.thumbs img').count(), 12)
  assert.match(await $('.still').last().innerText(), /55.00 s/)
  await $('.zoom').first().click()
  await $('dialog[open]').waitFor()
  await click('关闭')
  await $('.cols input[type=number]').nth(1).fill('3')
  await job('生成预览')
  await click('取消全选')
  assert.ok(await page.getByRole('button', { name: '保存选中（0）' }).isDisabled())
  await click('全选')
  await job('保存选中（3）')
  await page.evaluate(() => (window.cancelNextPicker = true))
  await click('全部导出到目录')
  await settle()
  assert.equal(await $('.thumbs img').count(), 3)
  await job('全部导出到目录')
  await go('smart')
  await job('生成预览')
  assert.ok(await $('.thumbs img').count())
  await go('sheet')
  await $('.cols select').last().selectOption('1280')
  await job('生成拼图')
  await page.waitForFunction(() => document.querySelector('.sheet img')?.naturalWidth === 1280)
  assert.equal((await download('下载拼图'))[0], 255)
  await go('convert')
  await $('fieldset input[type=file]').setInputFiles(srt)
  assert.match((await download('下载字幕')).toString(), /WEBVTT/)
  await $('.cols input[type=number]').fill('-2')
  assert.ok(await page.getByRole('button', { name: '下载字幕' }).isDisabled())
  await $('.cols input[type=number]').fill('0.5')
  await click('将偏移应用到校对草稿')
  await go('proof')
  assert.equal(await $('.cols input[type=number]').first().inputValue(), '0.5')
  await $('textarea').fill('撤销测试')
  await click('撤销本条修改')
  assert.equal(await $('textarea').inputValue(), 'FrameSlice')
  await $('textarea').fill('修改成功')
  assert.match((await download('下载字幕')).toString(), /修改成功/)
  await go('audio')
  await load(av)
  for (const id of ['audio', 'mute', 'remux', 'mux', 'subtitle']) {
    if (id !== 'audio') await go(id)
    if (id === 'mux') {
      await page.evaluate((raw) => {
        const dataTransfer = new DataTransfer()
        dataTransfer.items.add(new File([raw], 'drop.srt', { type: 'text/plain' }))
        document.querySelector('.tb').dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true }))
      }, srt.buffer.toString())
      assert.match(await $('.source').innerText(), /black-h264-aac.mp4/)
      assert.match(await $('fieldset').innerText(), /drop.srt/)
    }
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
    if (id === 'audio') {
      await job('试听')
      await page.waitForFunction(() => document.querySelector('audio')?.duration > 0)
      assert.equal(await $('.sound span').count(), 96)
      assert.match(await $('.stat').first().innerText(), /audio_.*m4a/)
    }
    if (id === 'subtitle') {
      await job('预览')
      assert.match(await $('.excerpt').innerText(), /FrameSlice/)
    }
    const exportButton = $('fieldset button.primary')
    assert.ok(await exportButton.isDisabled())
    await $('.cols .panel:last-child input[type=checkbox]').check()
    await job((await exportButton.innerText()).trim())
    if (id === 'subtitle') {
      await $('fieldset select').selectOption('srt')
      assert.ok(await exportButton.isDisabled())
      await $('.cols .panel:last-child input[type=checkbox]').check()
      await job((await exportButton.innerText()).trim())
    }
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
            text: /\.(srt|vtt)$/.test(file.name) ? await file.text() : '',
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
  assert.ok(outputs.some((o) => o.name.endsWith('.srt') && o.text.includes('00:00:01,100 --> 00:00:02,000')))
  await go('speech')
  await load(av)
  assert.equal(await $('fieldset input[type=radio]:checked').count(), 1)
  assert.equal(await $('fieldset pre').count(), 0)
  await page.route('https://**/*', (r) => r.abort())
  const worker = page.waitForEvent('worker', (w) => w.url().includes('transcribe.worker'))
  await click('开始识别')
  await worker
  await click('取消')
  await settle()
  assert.match(await $('.feedback').innerText(), /已取消/)
  assert.ok(await page.getByRole('button', { name: '开始识别' }).isEnabled())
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
