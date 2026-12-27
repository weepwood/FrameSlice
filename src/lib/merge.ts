import {
  EncodedPacket,
  EncodedPacketSink,
  EncodedVideoPacketSource,
  EncodedAudioPacketSource,
  Mp4OutputFormat,
  Output,
  StreamTarget,
} from 'mediabunny'
import { openInput } from './media'
import { checkCanceled } from './format'
import { PacketFingerprint, includePacketTime, fingerprintTrack, compareFingerprints } from './verify'
import type { TrackTimeline } from './verify'
import { isLeadingAacPreroll } from './coverage.mjs'
import { assertAvOnly } from './mp4-track-guard'
function signature(config: VideoDecoderConfig | AudioDecoderConfig) {
  const { description, ...rest } = config
  const bytes = description
    ? Array.from(
        ArrayBuffer.isView(description)
          ? new Uint8Array(description.buffer, description.byteOffset, description.byteLength)
          : new Uint8Array(description),
      )
    : []
  return JSON.stringify([Object.entries(rest).sort(([a], [b]) => a.localeCompare(b)), bytes])
}
const epsilon = 0.001
const timeline = (): TrackTimeline => ({ start: Infinity, end: -Infinity, maxPacketDuration: 0 })
/** Strict AV concatenation: every input has the same track topology, config and metadata.
 * AAC priming and a bounded final packet timing adjustment require explicit opt-in.
 * Reject gaps, overlaps and unsupported tracks.
 */
export async function mergeVideoOnly(
  files: File[],
  folder: FileSystemDirectoryHandle,
  signal: AbortSignal,
  onProgress: (n: number, label: string) => void,
  onFileStart: (name: string) => void,
  allowAacPreroll = false,
  alignAacTail = false,
) {
  if (files.length < 2 || files.length > 50) throw Error('请选择 2–50 个 MP4/MOV 视频')
  const inputs = files.map(openInput)
  try {
    const segments = await Promise.all(
      inputs.map(async (input, i) => {
        checkCanceled(signal)
        if (!/\.(mp4|m4v|mov)$/i.test(files[i].name)) throw Error('仅支持 MP4/MOV 输入')
        const [all, videos, audios, duration] = await Promise.all([
          input.getTracks(),
          input.getVideoTracks(),
          input.getAudioTracks(),
          input.computeDuration(),
        ])
        if (
          videos.length !== 1 ||
          audios.length > 8 ||
          all.length !== videos.length + audios.length ||
          !Number.isFinite(duration) ||
          duration <= 0
        )
          throw Error('只允许一个视频轨和最多八个音轨')
        await assertAvOnly(files[i], videos.length, audios.length)
        const video = videos[0],
          codec = await video.getCodec(),
          config = await video.getDecoderConfig(),
          rotation = await video.getRotation(),
          sink = new EncodedPacketSink(video),
          first = await sink.getFirstPacket()
        if (!codec || !config || !first || first.type !== 'key')
          throw Error('第 ' + (i + 1) + ' 段缺少编码配置，或者未以关键帧开始。')
        if (Math.abs(first.timestamp) > epsilon)
          throw Error(
            '第 ' +
              (i + 1) +
              ' 段视频起点为 ' +
              first.timestamp.toFixed(3) +
              ' 秒，无法直接对齐。请先使用截取片段选择安全区间，核对音画后再合并。',
          )
        const audio = await Promise.all(
          audios.map(async (a) => {
            const codec = await a.getCodec(),
              config = await a.getDecoderConfig(),
              languageCode = await a.getLanguageCode(),
              name = await a.getName()
            if (!codec || !config) throw Error('音轨编码配置缺失')
            return {
              codec,
              config,
              languageCode: languageCode || 'und',
              name: name || '',
              sink: new EncodedPacketSink(a),
              tail: null as null | { at: number; duration: number; delta: number },
              preroll: null as { timestamp: number; duration: number; bytes: number } | null,
            }
          }),
        )
        return { codec, config, rotation, duration, sink, audio }
      }),
    )
    const first = segments[0]
    if (
      segments.some(
        (s) =>
          s.codec !== first.codec ||
          signature(s.config) !== signature(first.config) ||
          s.rotation !== first.rotation ||
          s.audio.length !== first.audio.length ||
          s.audio.some(
            (a, i) =>
              a.codec !== first.audio[i].codec ||
              signature(a.config) !== signature(first.audio[i].config) ||
              a.languageCode !== first.audio[i].languageCode ||
              a.name !== first.audio[i].name,
          ),
      )
    )
      throw Error('输入视频或音轨配置、数量、顺序、语言或名称不一致')
    // Preflight all track timelines without loading packet bytes; no output until all inputs are accepted.
    for (const [part, s] of segments.entries()) {
      const containerDuration = s.duration
      onProgress(
        (0.06 * part) / segments.length,
        '检查第 ' + (part + 1) + ' / ' + segments.length + ' 段的音视频边界',
      )
      for (const [i, sink] of [s.sink, ...s.audio.map((a) => a.sink)].entries()) {
        const time = timeline()
        let count = 0,
          previousEnd = 0,
          scanned = 0,
          lastStart = 0,
          lastDuration = 0
        for await (const p of sink.packets(undefined, undefined, { metadataOnly: true })) {
          checkCanceled(signal)
          if (scanned++ === 0 && i > 0 && isLeadingAacPreroll(s.audio[i - 1].codec, p, 0)) {
            if (!allowAacPreroll)
              throw Error('检测到 AAC 编码前置包；如接受剔除播放区间外的完整包，请显式开启兼容选项')
            s.audio[i - 1].preroll = { timestamp: p.timestamp, duration: p.duration, bytes: p.byteLength }
            continue
          }
          includePacketTime(time, p)
          if (p.timestamp < -epsilon || p.timestamp + p.duration > containerDuration + epsilon)
            throw Error('输入包含负时间戳、编码前置包或越界媒体包')
          if (i > 0 && Math.abs(p.timestamp - previousEnd) > epsilon)
            throw Error('音频存在间隙或重叠，无法安全无损合并')
          lastStart = p.timestamp
          lastDuration = p.duration
          previousEnd = p.timestamp + p.duration
          if ((++count & 1023) === 0) await new Promise<void>((r) => setTimeout(r, 0))
        }
        if (!count || Math.abs(time.start) > epsilon)
          throw Error('第 ' + (part + 1) + ' 段轨道起点没有对齐，无法安全合并')
        // Each video timeline is the authoritative clock. Never accumulate AAC padding across seams.
        if (i === 0) {
          s.duration = time.end
          continue
        }
        const delta = s.duration - time.end
        if (Math.abs(delta) > epsilon) {
          const a = s.audio[i - 1]
          const bound = Math.min(1024 / a.config.sampleRate, time.maxPacketDuration, 0.05)
          if (
            a.codec !== 'aac' ||
            !Number.isFinite(bound) ||
            bound <= 0 ||
            Math.abs(delta) > bound + 1e-6 ||
            lastStart >= s.duration ||
            lastDuration + delta <= 0
          )
            throw Error(
              '第 ' +
                (part + 1) +
                ' 段音轨 ' +
                i +
                ' 与画面相差 ' +
                (Math.abs(delta) * 1000).toFixed(2) +
                ' 毫秒，超出可安全调整的时间区间',
            )
          if (!alignAacTail)
            throw Error(
              '第 ' +
                (part + 1) +
                ' 段 AAC 音轨与画面结束时间相差 ' +
                (Math.abs(delta) * 1000).toFixed(2) +
                ' 毫秒。请确认末包时长调整后重试。',
            )
          a.tail = { at: lastStart, duration: lastDuration + delta, delta }
        }
      }
    }
    const filename = 'frameslice-merged.mp4'
    onFileStart(filename)
    const handle = await folder.getFileHandle(filename, { create: true })
    let output: Output | undefined,
      complete = false
    try {
      output = new Output({
        format: new Mp4OutputFormat(),
        target: new StreamTarget(await handle.createWritable(), { chunked: true, chunkSize: 1024 * 1024 }),
      })
      const video = new EncodedVideoPacketSource(first.codec)
      output.addVideoTrack(video, { rotation: first.rotation })
      const audio = first.audio.map((a) => {
        const source = new EncodedAudioPacketSource(a.codec)
        output!.addAudioTrack(source, { languageCode: a.languageCode, name: a.name })
        return source
      })
      await output.start()
      const digests = Array.from({ length: 1 + audio.length }, () => new PacketFingerprint()),
        times = digests.map(timeline),
        seq = digests.map(() => 0)
      const total = segments.reduce((n, s) => n + s.duration, 0)
      let lastProgress = -1
      // Each producer traverses the whole sequence independently to avoid blocking interleaved mux queues at clip boundaries.
      const pumpVideo = async () => {
        let offset = 0
        for (const s of segments) {
          for await (const p of s.sink.packets()) {
            checkCanceled(signal)
            const packet = new EncodedPacket(
              p.data,
              p.type,
              offset + p.timestamp,
              p.duration,
              seq[0]++,
              p.byteLength,
              p.sideData,
            )
            await video.add(packet, seq[0] === 1 ? { decoderConfig: first.config } : undefined)
            digests[0].add(p.data)
            includePacketTime(times[0], packet)
            const point = Math.floor(((offset + p.timestamp) / total) * 720)
            if (point > lastProgress) {
              lastProgress = point
              onProgress(0.06 + point / 1000, '正在合并视频轨')
            }
            if ((seq[0] & 1023) === 0) await new Promise<void>((r) => setTimeout(r, 0))
          }
          offset += s.duration
        }
        video.close()
      }
      const pumps = [
        pumpVideo(),
        ...audio.map(async (source, i) => {
          let offset = 0
          for (const s of segments) {
            let packetIndex = 0
            for await (const p of s.audio[i].sink.packets()) {
              checkCanceled(signal)
              const expected = s.audio[i].preroll
              if (packetIndex++ === 0 && expected) {
                if (
                  p.timestamp !== expected.timestamp ||
                  p.duration !== expected.duration ||
                  p.byteLength !== expected.bytes
                )
                  throw Error('AAC 前置包与预检不一致')
                continue
              }
              const tail = s.audio[i].tail
              const packet = new EncodedPacket(
                p.data,
                p.type,
                offset + p.timestamp,
                tail && p.timestamp === tail.at ? tail.duration : p.duration,
                seq[i + 1]++,
                p.byteLength,
                p.sideData,
              )
              await source.add(
                packet,
                seq[i + 1] === 1 ? { decoderConfig: first.audio[i].config } : undefined,
              )
              digests[i + 1].add(p.data)
              includePacketTime(times[i + 1], packet)
              if ((seq[i + 1] & 1023) === 0) await new Promise<void>((r) => setTimeout(r, 0))
            }
            offset += s.duration
          }
          source.close()
        }),
      ]
      try {
        await Promise.all(pumps)
      } catch (e) {
        await output.cancel().catch(() => {})
        await Promise.allSettled(pumps)
        throw e
      }
      onProgress(0.79, '正在完成封装')
      await output.finalize()
      checkCanceled(signal)
      const file = await handle.getFile(),
        readback = openInput(file)
      try {
        const [v, a] = await Promise.all([readback.getVideoTracks(), readback.getAudioTracks()])
        await assertAvOnly(file, v.length, a.length)
        if (v.length !== 1 || a.length !== audio.length) throw Error('合并输出轨道数量不一致')
        const tracks = [...v, ...a],
          expected = [first.codec, ...first.audio.map((a) => a.codec)]
        const totalBytes = digests.reduce((n, d) => n + d.digest().bytes, 0)
        let verified = 0
        for (let i = 0; i < tracks.length; i++) {
          if ((await tracks[i].getCodec()) !== expected[i]) throw Error('合并输出编码不一致')
          const sink = new EncodedPacketSink(tracks[i]),
            [head, tail] = await Promise.all([sink.getFirstPacket(), sink.getPacket(Infinity)])
          if (
            !head ||
            !tail ||
            (i === 0 && head.type !== 'key') ||
            Math.abs(head.timestamp - times[i].start) > epsilon ||
            Math.abs(tail.timestamp + tail.duration - times[i].end) > epsilon
          )
            throw Error('合并输出时间边界不一致')
          compareFingerprints(
            digests[i].digest(),
            await fingerprintTrack(sink, signal, (bytes) =>
              onProgress(
                0.8 + (0.19 * (verified + bytes)) / totalBytes,
                '正在回读校验轨道 ' + (i + 1) + ' / ' + tracks.length,
              ),
            ),
            '轨道 ' + (i + 1),
          )
          verified += digests[i].digest().bytes
        }
      } finally {
        readback.dispose()
      }
      const excludedAacPreroll = segments.flatMap((s) =>
        s.audio.flatMap((a) => (a.preroll ? [a.preroll] : [])),
      )
      complete = true
      onProgress(1, '合并及逐轨深度校验完成')
      return {
        filename,
        bytes: file.size,
        adjustedAacTails: segments.flatMap((s) => s.audio.flatMap((a) => (a.tail ? [a.tail.delta] : []))),
        trackIds: ['video', ...audio.map((_, i) => 'audio:' + (i + 1))],
        excludedAacPreroll: {
          packets: excludedAacPreroll.length,
          bytes: excludedAacPreroll.reduce((n, p) => n + p.bytes, 0),
        },
      }
    } finally {
      if (!complete) {
        await output?.cancel().catch(() => {})
        await folder.removeEntry(filename).catch(() => {})
      }
    }
  } finally {
    for (const input of inputs) input.dispose()
  }
}
