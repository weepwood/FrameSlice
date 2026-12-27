import type { ContainerFormat, ContainerKind } from './container-ops'
export function extensionForTrack(
  codec: string,
  kind: ContainerKind,
): { ext: string; format: ContainerFormat } {
  if (kind === 'video') return { ext: 'mkv', format: 'mkv' }
  if (codec === 'aac') return { ext: 'm4a', format: 'mp4' }
  if (codec === 'flac') return { ext: 'flac', format: 'flac' }
  if (codec === 'mp3') return { ext: 'mp3', format: 'mp3' }
  if (codec === 'opus' || codec === 'vorbis') return { ext: 'ogg', format: 'ogg' }
  return { ext: 'mkv', format: 'mkv' }
}

// Extraction produces normalized WebVTT with no settings or cue identifiers.
export function normalizedVttToSrt(text: string) {
  const blocks = text.trim().split('\n\n')
  if (blocks.shift() !== 'WEBVTT' || !blocks.length) throw Error('无法转换字幕头')
  return blocks
    .map((block, i) => {
      const [line, ...body] = block.split('\n')
      if (!line.includes(' --> ') || !body.length) throw Error('无法转换字幕时间')
      return i + 1 + '\n' + line.replaceAll('.', ',') + '\n' + body.join('\n') + '\n'
    })
    .join('\n')
}
