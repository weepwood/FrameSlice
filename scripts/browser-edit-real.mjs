/** Optional integration check. Requires ffmpeg, ffprobe and a production preview at APP_URL. */
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import assert from 'node:assert/strict'
import { chromium, firefox } from 'playwright-core'

const native = process.env.EDIT_BROWSER === 'firefox'
const root = process.env.APP_URL ?? 'http://127.0.0.1:4173/FrameSlice/'
const dir = await mkdtemp(join(tmpdir(), 'frameslice-edits-'))
const ff = (...args) =>
  execFileSync('ffmpeg', ['-nostdin', '-v', 'error', '-xerror', ...args], { maxBuffer: 8 * 1024 * 1024 })
const frames = (file) =>
  ff('-i', file, '-map', '0:v', '-fps_mode', 'passthrough', '-f', 'framecrc', '-')
    .toString()
    .trim()
    .split('\n')
    .filter((l) => !l.startsWith('#'))
    .map((l) => l.split(',').at(-1).trim())
const probe = (file) =>
  JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', file])).streams
const inputs = [1, 2].map((i) => join(dir, 'clip' + i + '.mp4'))
let browser
try {
  for (const [i, file] of inputs.entries()) {
    ff(
      '-f',
      'lavfi',
      '-i',
      'testsrc2=size=320x180:rate=30:duration=6',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=' + (i + 1) * 400 + ':sample_rate=48000:duration=6',
      '-vf',
      'hue=h=' + i * 60,
      '-c:v',
      'libx264',
      '-g',
      '30',
      '-sc_threshold',
      '0',
      '-bf',
      '3',
      '-c:a',
      'aac',
      file,
    )
  }
  const source = inputs.map(frames)
  browser = await (native ? firefox : chromium).launch({
    headless: true,
    executablePath: native ? undefined : process.env.CHROME_PATH,
  })
  const p = await browser.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.on('dialog', (d) => d.accept())
  if (!native)
    await p.addInitScript(() =>
      Object.defineProperty(window, 'showDirectoryPicker', { value: () => navigator.storage.getDirectory() }),
    )
  const wait = () => p.waitForFunction(() => !document.querySelector('fieldset:disabled'))
  const click = (name) => p.getByRole('button', { name, exact: true }).click()
  const run = async (name) => {
    await click(name)
    await wait()
    return p.locator('.feedback').innerText()
  }
  const save = async (mode) => {
    const file = join(dir, mode + '.mp4')
    if (native) {
      await p.locator('.nav[href="#/jobs"]').click()
      await p.waitForURL('**/#/jobs')
      await p.reload()
      const [d] = await Promise.all([p.waitForEvent('download'), click('下载文件')])
      await d.saveAs(file)
      await click('清除此组')
      await p.getByRole('button', { name: '下载文件' }).waitFor({ state: 'hidden' })
    } else {
      const [d] = await Promise.all([
        p.waitForEvent('download'),
        p.evaluate(async (mode) => {
          for await (const dir of (await navigator.storage.getDirectory()).values()) {
            if (!dir.name.startsWith('FrameSlice-' + mode + '-')) continue
            for await (const handle of dir.values()) {
              const a = document.createElement('a')
              a.href = URL.createObjectURL(await handle.getFile())
              a.download = handle.name
              a.click()
              return
            }
          }
          throw Error('missing output')
        }, mode),
      ])
      await d.saveAs(file)
    }
    return file
  }
  await p.goto(root + '#/merge')
  await p.locator('fieldset input[type=file]').setInputFiles(inputs)
  await wait()
  const merge = native ? '合并视频' : '选择目录并合并'
  assert.match(await run(merge), /前置包|末包/)
  await p.locator('fieldset input[type=checkbox]').check()
  assert.match(await run(merge), /完成深度校验/)
  const merged = await save('merge')
  const [v, a] = probe(merged)
  assert.equal(+v.duration, 12)
  assert.ok(Math.abs(+a.duration - 12) < 0.001)
  assert.deepEqual(frames(merged), source.flat())
  // Independent decode on both sides of the seam: the first and second clips carry different tones.
  const pcm = ff('-i', merged, '-map', '0:a:0', '-ac', '1', '-ar', '48000', '-f', 's16le', '-')
  function hz(t) {
    let crosses = 0
    for (let i = 48000 * t; i < 48000 * t + 12000; i++)
      if (pcm.readInt16LE(i * 2) <= 0 && pcm.readInt16LE(i * 2 + 2) > 0) crosses++
    return crosses * 4
  }
  assert.ok(Math.abs(hz(5.5) - 400) < 12 && Math.abs(hz(6.25) - 800) < 12)
  await p.goto(root + '#/trim')
  await p.locator('.tb>input[type=file]').setInputFiles(inputs[0])
  await wait()
  await run('扫描安全切点')
  await p.locator('.cols select').first().selectOption({ index: 1 })
  await p.locator('.cols select').last().selectOption({ index: 4 })
  assert.match(await run('保存片段'), /完成深度校验/)
  const trim = await save('trim')
  const [tv, ta] = probe(trim)
  assert.deepEqual(frames(trim), source[0].slice(30, 120))
  assert.ok(+ta.start_time >= 0 && +ta.start_time < 1024 / 48000)
  assert.ok(Math.abs(+tv.duration - 3) < 0.001 && Math.abs(+ta.duration + +ta.start_time - 3) < 0.001)
  // A long missing tail must still fail even with the AAC compatibility checkbox.
  const gap = join(dir, 'gap.mp4')
  ff('-i', inputs[0], '-t', '5', '-i', inputs[0], '-map', '0:v', '-map', '1:a', '-c', 'copy', gap)
  await p.goto(root + '?bad=1#/merge')
  await p.locator('fieldset input[type=file]').setInputFiles([gap, gap])
  await wait()
  await p.locator('fieldset input[type=checkbox]').check()
  assert.match(await run(merge), /超出可安全调整|时间区间/)
  // Nonzero video start with earlier audio is legal for a trim, not a full split.
  const offset = join(dir, 'offset.mp4')
  ff(
    '-itsoffset',
    '0.45',
    '-i',
    inputs[0],
    '-i',
    inputs[0],
    '-map',
    '0:v',
    '-map',
    '1:a',
    '-c',
    'copy',
    offset,
  )
  await p.goto(root + '?offset=1#/trim')
  await p.locator('.tb>input[type=file]').setInputFiles(offset)
  await wait()
  await run('扫描安全切点')
  await p.locator('.cols select').first().selectOption({ index: 1 })
  await p.locator('.cols select').last().selectOption({ index: 4 })
  assert.match(await run('保存片段'), /完成深度校验/)
  await p.goto(root + '?offset=1#/split')
  assert.match(await run('预览分割计划'), /音轨包含分割边界外/)
  assert.deepEqual(errors, [])
  console.log(
    JSON.stringify({
      browser: browser.version(),
      nativeFirefox: native,
      mergeFrames: 360,
      mergeSeconds: +v.duration,
      seamHz: [hz(5.5), hz(6.25)],
      trimFrames: 90,
      trimSeconds: +tv.duration,
      audioStart: +ta.start_time,
    }),
  )
} finally {
  await browser?.close()
  await rm(dir, { recursive: true, force: true })
}
