import { ensure } from '../assert.ts'
import {
  STRUDEL_PROTOCOL,
  STRUDEL_SAMPLE_RATE,
  validateStrudelCode,
  type StrudelTrackSpec,
} from '../dsl.ts'
import { parseStrudel } from '../expression.ts'
import type { PublicTrack } from '../game.ts'
import { audioStats, parseWav, scoreAudio } from '../score.ts'

type Metadata = Omit<StrudelTrackSpec, 'referenceCode' | 'demo'>
export type Draft = Omit<StrudelTrackSpec, 'cps' | 'durationSec' | 'demo'> & { cycles: number }
export type TrackData = PublicTrack & { audio: Uint8Array; practiceOnly?: true }
export type AuthorTrack = StrudelTrackSpec & { audio: Uint8Array }

export const MAX_SECONDS = 60
export const MAX_PACKAGE_BYTES = 8 * 1024 * 1024
const maxWavBytes = 44 + STRUDEL_SAMPLE_RATE * MAX_SECONDS * 4

function object(value: unknown, keys: string[]): asserts value is Record<string, unknown> {
  ensure(value && typeof value === 'object' && !Array.isArray(value), '题包应为 JSON 对象')
  ensure(
    Object.keys(value).every((key) => keys.includes(key)),
    '题包包含未声明的字段',
  )
}

function text(value: unknown, label: string, max: number, required = true) {
  ensure(typeof value === 'string' && value.length <= max, label + '格式或长度不正确')
  ensure(!required || value.trim().length, label + '不能为空')
  return value.trim()
}

function numberIn(value: unknown, label: string, min: number, max: number, integer = true) {
  ensure(
    typeof value === 'number' &&
      value >= min &&
      value <= max &&
      (!integer || Number.isInteger(value)),
    label + '应为 ' + min + '～' + max + (integer ? ' 的整数' : ' 之间的数值'),
  )
  return value
}

const publicKeys = [
  'id',
  'title',
  'level',
  'bpm',
  'cps',
  'durationSec',
  'renderLimit',
  'maxChars',
  'maxLines',
  'description',
  'focus',
  'wavBase64',
  'practiceOnly',
]

// Explicit projection in both directions. Never spread an author or host object into a handout.
function metadata(raw: Partial<Record<keyof Metadata, unknown>>): Metadata {
  const id = text(raw.id, '曲目 ID', 64)
  ensure(
    /^[a-z0-9][a-z0-9_-]*$/i.test(id),
    '曲目 ID 须以字母或数字开头，只含字母、数字、连字符或下划线',
  )
  const bpm = numberIn(raw.bpm, 'BPM', 24, 960, false)
  const cps = numberIn(raw.cps, 'CPS', 0.1, 4, false)
  ensure(Math.abs(bpm / 240 - cps) < 1e-9, 'BPM 与 CPS 不一致')
  return {
    id,
    title: text(raw.title, '曲名', 100),
    level: numberIn(raw.level, '难度', 1, 5),
    bpm,
    cps,
    durationSec: numberIn(raw.durationSec, '时长（秒）', 0.25, MAX_SECONDS, false),
    renderLimit: numberIn(raw.renderLimit, '渲染额度', 1, 100),
    maxChars: numberIn(raw.maxChars, '字符上限', 1, 16384),
    maxLines: numberIn(raw.maxLines, '行数上限', 1, 1024),
    description: text(raw.description, '描述', 1000, false),
    focus: text(raw.focus, '考察重点', 300, false),
  }
}

function checkCycles(track: Metadata) {
  const cycles = numberIn(Math.round(track.durationSec * track.cps), '循环数', 1, 16)
  // Existing recordings can use a duration rounded to the nearest 10 ms.
  ensure(Math.abs(track.durationSec - cycles / track.cps) <= 0.005001, '时长必须覆盖完整循环')
}

function checkReference(track: StrudelTrackSpec) {
  const metrics = validateStrudelCode(track.referenceCode, track)
  const cps = parseStrudel(track.referenceCode).cps
  ensure(
    cps === undefined || Math.abs(cps - track.cps) < 1e-9,
    '参考代码的速度与题目 BPM 不一致，请同步速度或移除代码开头的速度声明',
  )
  return metrics
}

export function createTrack(draft: Draft): StrudelTrackSpec {
  const cycles = numberIn(draft.cycles, '循环数', 1, 16)
  const cps = draft.bpm / 240
  const track = {
    ...metadata({ ...draft, cps, durationSec: cycles / cps }),
    referenceCode: draft.referenceCode,
  }
  checkReference(track)
  return track
}

// Only canonical, exact-length PCM can enter a handout. Extra RIFF metadata
// can contain the author's name, software settings or even the source code.
function checkAudio(audio: Uint8Array, durationSec: number) {
  const rate = STRUDEL_SAMPLE_RATE
  ensure(
    audio instanceof Uint8Array && audio.length === 44 + Math.ceil(durationSec * rate) * 4,
    '目标 WAV 与曲目时长不匹配',
  )
  const v = new DataView(audio.buffer, audio.byteOffset, audio.byteLength)
  ensure(
    String.fromCharCode(...audio.subarray(12, 16)) === 'fmt ' &&
      String.fromCharCode(...audio.subarray(36, 40)) === 'data' &&
      v.getUint32(4, true) === audio.length - 8 &&
      v.getUint32(16, true) === 16 &&
      v.getUint16(20, true) === 1 &&
      v.getUint16(22, true) === 2 &&
      v.getUint32(24, true) === rate &&
      v.getUint32(28, true) === rate * 4 &&
      v.getUint16(32, true) === 4 &&
      v.getUint16(34, true) === 16 &&
      v.getUint32(40, true) === audio.length - 44,
    '目标音频须为标准 22050 Hz 双声道 16 位 PCM WAV',
  )
  const stats = audioStats(parseWav(audio))
  ensure(!stats.silent, '目标音乐不能是静音')
  return stats
}

function toBase64(audio: Uint8Array) {
  let binary = ''
  for (let i = 0; i < audio.length; i += 8192)
    binary += String.fromCharCode(...audio.subarray(i, i + 8192))
  return btoa(binary)
}

function validateTrack(track: PublicTrack): TrackData {
  const meta = metadata(track)
  ensure(track.audio instanceof Uint8Array, '请先加载曲目的 WAV 数据')
  checkAudio(track.audio, meta.durationSec)
  return {
    ...meta,
    audio: track.audio,
    ...(track.practiceOnly && { practiceOnly: true as const }),
  }
}

export function validateChallenge(track: PublicTrack): TrackData {
  ensure(!track.practiceOnly, '外部 WAV 仅可练习')
  const data = validateTrack(track)
  checkCycles(data)
  return data
}

export function trackObject(track: PublicTrack) {
  const { audio, ...meta } = validateTrack(track)
  return { ...meta, wavBase64: toBase64(audio) }
}

export function parseTrackObject(raw: unknown): TrackData {
  object(raw, publicKeys)
  ensure(raw.practiceOnly === undefined || raw.practiceOnly === true, '无效的练习标记')
  const meta = metadata(raw)
  const base64 = raw.wavBase64
  ensure(
    typeof base64 === 'string' &&
      base64.length <= Math.ceil(maxWavBytes / 3) * 4 &&
      base64.length % 4 === 0 &&
      /^[A-Za-z0-9+/]+={0,2}$/.test(base64),
    '目标 WAV 编码无效',
  )
  const binary = atob(base64)
  const audio = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) audio[i] = binary.charCodeAt(i)
  checkAudio(audio, meta.durationSec)
  return { ...meta, audio, ...(raw.practiceOnly && { practiceOnly: true as const }) }
}

function packet(track: PublicTrack) {
  const data = trackObject(track)
  ensure(!data.practiceOnly, '外部 WAV 仅可练习')
  checkCycles(data)
  return { version: 1, protocol: STRUDEL_PROTOCOL, track: data }
}

export function exportChallenge(track: PublicTrack) {
  return JSON.stringify({ kind: 'challenge', ...packet(track) })
}

export function exportAuthor(track: AuthorTrack) {
  checkReference(track)
  return JSON.stringify({ kind: 'author', ...packet(track), referenceCode: track.referenceCode })
}

function parsePacket(source: string, kind: 'challenge' | 'author') {
  ensure(typeof source === 'string' && source.length <= MAX_PACKAGE_BYTES, '题包超过大小限制')
  const raw: unknown = JSON.parse(source)
  object(raw, [
    'version',
    'protocol',
    'kind',
    'track',
    ...(kind === 'author' ? ['referenceCode'] : []),
  ])
  ensure(
    raw.version === 1 && raw.protocol === STRUDEL_PROTOCOL && raw.kind === kind,
    '题包类型、版本或协议不匹配',
  )
  const track = parseTrackObject(raw.track)
  ensure(!track.practiceOnly, '练习曲不能用作挑战题')
  checkCycles(track)
  return { track, referenceCode: raw.referenceCode }
}

export function parseChallenge(source: string): TrackData {
  return parsePacket(source, 'challenge').track
}

export function parseAuthor(source: string): AuthorTrack {
  const { track, referenceCode } = parsePacket(source, 'author')
  ensure(typeof referenceCode === 'string', '作者包缺少参考代码')
  const author = { ...track, referenceCode }
  checkReference(author)
  return author
}

// Render twice so this also probes reproducibility and scores the actual output.
export async function selfTest(
  spec: StrudelTrackSpec,
  render: (input: {
    code: string
    durationSec: number
    cps: number
  }) => Promise<{ wav: Uint8Array; scheduled: number }>,
) {
  const meta = metadata(spec)
  checkCycles(meta)
  const track = { ...meta, referenceCode: spec.referenceCode }
  const metrics = checkReference(track)
  const input = { code: track.referenceCode, durationSec: track.durationSec, cps: track.cps }
  const first = await render(input)
  ensure(first.scheduled > 0 && first.scheduled <= 2000, '有效音符事件数须为 1～2000')
  const stats = checkAudio(first.wav, track.durationSec)
  const second = await render(input)
  checkAudio(second.wav, track.durationSec)
  const score = scoreAudio(first.wav, second.wav)
  return {
    track: { ...track, audio: first.wav },
    score,
    stats,
    metrics,
    events: first.scheduled,
    repeatable: first.wav.every((value, i) => value === second.wav[i]),
  }
}

export function practiceFromWav(audio: Uint8Array, title: string, bpm = 120): TrackData {
  const frames = (audio.byteLength - 44) / 4
  // Keep Math.ceil(seconds * sampleRate) equal to the original frame count.
  const durationSec = Math.floor((frames * 1e9) / STRUDEL_SAMPLE_RATE) / 1e9
  const meta = metadata({
    id: 'wav-practice',
    title,
    level: 1,
    bpm,
    cps: bpm / 240,
    durationSec,
    renderLimit: 100,
    maxChars: 16384,
    maxLines: 1024,
    description: '自选 WAV 练习',
    focus: '',
  })
  checkAudio(audio, durationSec)
  return { ...meta, audio, practiceOnly: true }
}
