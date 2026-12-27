import { trackObject, parseTrackObject } from './author/index.ts'
import { STRUDEL_PROTOCOL, STRUDEL_SAMPLE_RATE } from './dsl.ts'
import {
  type EarReplay,
  type EarVersion,
  type PublicTrack,
  checkDraft,
  gradeAudio,
} from './game.ts'
import { parseWav } from './score.ts'
import { ensure } from './assert.ts'

const format = 'strudel-ear/replay-1'
export const replayMaxBytes = 128 * 1024 * 1024

function encodeVersion({ code, audio, effectiveCps }: EarVersion) {
  ensure(typeof audio !== 'string', '导出前请先加载版本音频')
  let binary = ''
  for (let i = 0; i < audio.length; i += 8192)
    binary += String.fromCharCode(...audio.subarray(i, i + 8192))
  return { code, wavBase64: btoa(binary), effectiveCps }
}

// Replays are self-contained, never executable programs or external audio URLs.
// Recompute the final score on import instead of trusting an editable number.
export function stringifyReplay(record: EarReplay): string {
  const size = [record.final, ...record.versions].reduce(
    (size, v) => size + v.audio.length,
    record.track.audio.length,
  )
  ensure((size * 4) / 3 < replayMaxBytes, '回放超过 128 MiB，请减少历史版本')
  const text = JSON.stringify({
    format,
    protocol: STRUDEL_PROTOCOL,
    track: trackObject(record.track),
    versions: record.versions.map(encodeVersion),
    final: encodeVersion(record.final),
  })
  ensure(text.length <= replayMaxBytes, '回放过大')
  return text
}

function decodeVersion(raw: unknown, track: PublicTrack): EarVersion {
  ensure(raw && typeof raw === 'object', '回放缺少版本')
  const { code, wavBase64, effectiveCps } = raw as Record<string, unknown>
  ensure(
    typeof code === 'string' && typeof wavBase64 === 'string' && wavBase64.length < 8_000_000,
    '无效的回放版本',
  )
  ensure(
    effectiveCps === undefined ||
      (typeof effectiveCps === 'number' &&
        Number.isFinite(effectiveCps) &&
        effectiveCps >= 0.1 &&
        effectiveCps <= 4),
    '无效的播放速度',
  )
  checkDraft(track, code)
  const bytes = atob(wavBase64)
  const audio = new Uint8Array(bytes.length)
  for (let i = 0; i < bytes.length; i++) audio[i] = bytes.charCodeAt(i)
  const wav = parseWav(audio)
  ensure(
    wav.channels === 2 &&
      wav.sampleRate === STRUDEL_SAMPLE_RATE &&
      Math.abs(wav.frames - track.durationSec * STRUDEL_SAMPLE_RATE) <= 1,
    '回放音频规格或时长不符',
  )
  return { code, audio, effectiveCps }
}

export function parseReplay(text: string): EarReplay {
  ensure(text.length <= replayMaxBytes, '回放过大')
  const raw = JSON.parse(text)
  ensure(
    raw?.format === format &&
      raw.protocol === STRUDEL_PROTOCOL &&
      Array.isArray(raw.versions) &&
      raw.versions.length <= 1024,
    '不支持的回放格式或协议',
  )
  const track = parseTrackObject(raw.track)
  const final = decodeVersion(raw.final, track)
  final.score = gradeAudio(track.audio, final.audio as Uint8Array)
  return { track, versions: raw.versions.map((v: unknown) => decodeVersion(v, track)), final }
}
