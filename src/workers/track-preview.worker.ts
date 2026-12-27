import { AudioSampleSink } from 'mediabunny'
import { openInput } from '../lib/media'
import { extractMp4Text } from '../lib/mp4-text-extract'
import { extractMkvText } from '../lib/mkv-text-extract'
import { normalizedVttToSrt } from '../lib/track-format'
import type { ContainerTrack } from '../lib/container-ops'

// Bound preview decoding independently of the source duration. Exports copy the original packets.
async function audio(file: File, id: string) {
  const input = openInput(file)
  try {
    const track = (await input.getAudioTracks()).find((t) => 'audio:' + t.id === id)
    if (!track || !(await track.canDecode())) throw Error('浏览器不能解码此音轨，仍可尝试无损提取。')
    const rate = await track.getSampleRate()
    if (rate <= 0 || rate > 192000) throw Error('试听不支持该采样率')
    const limit = rate * 12,
      wav = new ArrayBuffer(44 + limit * 2),
      view = new DataView(wav)
    let offset = 0
    for await (const sample of new AudioSampleSink(track).samples()) {
      try {
        if (sample.sampleRate !== rate || sample.numberOfChannels > 32) throw Error('音轨参数不适合试听')
        const frames = Math.min(sample.numberOfFrames, limit - offset)
        const plane = new Float32Array(frames),
          mono = new Float32Array(frames)
        for (let channel = 0; channel < sample.numberOfChannels; channel++) {
          sample.copyTo(plane, { planeIndex: channel, format: 'f32-planar', frameCount: frames })
          for (let j = 0; j < frames; j++) mono[j] += plane[j] / sample.numberOfChannels
        }
        for (const x of mono) view.setInt16(44 + 2 * offset++, Math.max(-1, Math.min(1, x)) * 32767, true)
        if (offset === limit) break
      } finally {
        sample.close()
      }
    }
    if (!offset) throw Error('没有可试听的音频')
    const peaks = Array<number>(96).fill(0)
    for (let i = 0; i < offset; i++) {
      const bin = Math.floor((i * peaks.length) / offset)
      peaks[bin] = Math.max(peaks[bin], Math.abs(view.getInt16(44 + i * 2, true)) / 32768)
    }
    const chars = (at: number, s: string) =>
      new Uint8Array(wav, at, s.length).set(new TextEncoder().encode(s))
    chars(0, 'RIFF')
    chars(8, 'WAVEfmt ')
    chars(36, 'data')
    for (const [i, n] of [
      [4, 36 + offset * 2],
      [16, 16],
      [24, rate],
      [28, rate * 2],
      [40, offset * 2],
    ])
      view.setUint32(i, n, true)
    for (const [i, n] of [
      [20, 1],
      [22, 1],
      [32, 2],
      [34, 16],
    ])
      view.setUint16(i, n, true)
    return { peaks, blob: new Blob([new Uint8Array(wav, 0, 44 + offset * 2)], { type: 'audio/wav' }) }
  } finally {
    input.dispose()
  }
}
self.onmessage = async ({ data }: { data: { file: File; track: ContainerTrack; format: string } }) => {
  try {
    const { file, track, format } = data
    if (track.kind === 'audio') {
      self.postMessage(await audio(file, track.id))
      return
    }
    const num = Number(track.id.split(':')[1]),
      ass = track.codec === 'S_TEXT/ASS'
    const signal = new AbortController().signal
    const text = track.id.startsWith('mkv:')
      ? await extractMkvText(file, num, signal, ass ? 'ass' : 'vtt')
      : await extractMp4Text(file, num, signal)
    const body = !ass && format === 'srt' ? normalizedVttToSrt(text.webvtt) : text.webvtt
    self.postMessage({ body: body.slice(0, 4000), count: text.count })
  } catch (e) {
    self.postMessage({ error: e instanceof Error ? e.message : String(e) })
  }
}
