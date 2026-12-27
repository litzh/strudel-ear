import { audioStats, parseWav, type AudioStats } from '../score.ts'
import type { StrudelSoundSpec } from '../dsl.ts'
import type { checkDraft, PublicTrack } from '../game.ts'

type Task = Omit<PublicTrack, 'audio' | 'referenceCode'>
type Inspection = ReturnType<typeof checkDraft> & { events: number; effectiveCps: number }

export interface Instruments {
  track: Task & { audio: Uint8Array }
  sounds: StrudelSoundSpec[]
  readonly remaining: number
  preview(sound: string): Promise<Uint8Array>
  check(code: string): Promise<Inspection>
  render(code: string): Promise<{ wav: Uint8Array; stats: AudioStats }>
}

export type Agent = (tools: Instruments, signal: AbortSignal) => string | Promise<string>

// Summarize the onsets in a four-beat cycle without consulting a reference pattern.
// The first part of each step is weighted equally across cycles.
export function analyze(wav: Uint8Array, cps: number) {
  const decoded = parseWav(wav)
  const { frames, sampleRate, left, right } = decoded
  if (!Number.isFinite(cps) || cps < 0.1 || cps > 4) throw Error('无效的 cps')
  if (!sampleRate) throw Error('无效的采样率')
  const step = sampleRate / (cps * 16)
  const levels = []
  for (let i = 0; i < 16; i++) {
    let energy = 0,
      high = 0,
      count = 0
    for (let start = i * step; start < frames; start += 16 * step) {
      const end = Math.min(frames, Math.floor(start + Math.min(step, sampleRate * 0.06)))
      for (let j = Math.floor(start); j < end; j++) {
        energy += left[j] ** 2 + right[j] ** 2
        if (j > 0) high += (left[j] - left[j - 1]) ** 2 + (right[j] - right[j - 1]) ** 2
        count++
      }
    }
    const rms = (sum: number) => Number(Math.sqrt(sum / Math.max(1, 2 * count)).toFixed(5))
    levels.push({ rms: rms(energy), brightness: rms(high) })
  }
  return { stats: audioStats(decoded), levels }
}

// A small deterministic offline strategy. Estimate a repeated drum loop, then
// calibrate its gain with one audition when the character budget permits.
export const infer: Agent = async ({ track, render }) => {
  const { stats, levels } = analyze(track.audio, track.cps)
  const loud = Math.max(...levels.map((step) => step.rms))
  const bright = Math.max(...levels.map((step) => step.brightness))
  const rhythm = levels.map(({ rms, brightness }) =>
    rms > 0 && rms >= loud * 0.7 ? 'bd' : brightness > 0 && brightness >= bright * 0.5 ? 'hh' : '~',
  )
  const base = rhythm.every((item) => item === '~') ? 's("bd*4")' : 's("' + rhythm.join(' ') + '")'
  const fits = (code: string) => code.replace(/\s/g, '').length <= track.maxChars
  const pattern = [base, 's("bd*4")', 's("bd")'].find(fits)
  if (!pattern) throw Error('字符额度不足以复现鼓点')
  const trial = await render(pattern)
  const gain = Math.min(1.2, Math.max(0.05, stats.rms / Math.max(trial.stats.rms, 1e-4)))
  const adjusted = pattern + '.gain(' + gain.toFixed(2) + ')'
  return fits(adjusted) ? adjusted : pattern
}

type Observation = ReturnType<typeof analyze> | { wavBase64: string; mimeType: 'audio/wav' }
export type Action =
  { action: 'preview'; sound: string } | { action: 'check' | 'render' | 'submit'; code: string }

type Reply = { ok: true; result: Inspection | Observation } | { ok: false; error: string }
export interface ModelTurn {
  track: Task
  sounds: StrudelSoundSpec[]
  target: Observation
  remaining: number
  history: { request: Action; reply: Reply }[]
}
export type Model = (turn: ModelTurn, signal: AbortSignal) => Action | Promise<Action>

/** A provider adapter only needs to translate one turn into a tool call or submission. */
export function modelAgent(
  decide: Model,
  mode: 'analysis' | 'audio' = 'analysis',
  maxTurns = 32,
): Agent {
  if (!['analysis', 'audio'].includes(mode)) throw Error('未知模型输入方式')
  if (!Number.isSafeInteger(maxTurns) || maxTurns < 1 || maxTurns > 128) throw Error('模型轮数无效')
  return async (tools, signal) => {
    const { audio, ...track } = tools.track
    const observe = (wav: Uint8Array, cps = track.cps): Observation =>
      mode === 'audio'
        ? { wavBase64: Buffer.from(wav).toString('base64'), mimeType: 'audio/wav' }
        : analyze(wav, cps)
    const target = observe(audio)
    const history: ModelTurn['history'] = []
    for (let i = 0; i < maxTurns; i++) {
      signal.throwIfAborted()
      const raw = await decide(
        structuredClone({
          track,
          sounds: tools.sounds,
          target,
          remaining: tools.remaining,
          history,
        }),
        signal,
      )
      signal.throwIfAborted()
      const request = structuredClone(raw)
      if (request?.action === 'submit') return request.code
      let reply: Reply
      try {
        if (request?.action === 'check') {
          reply = { ok: true, result: await tools.check(request.code) }
        } else if (request?.action === 'render') {
          reply = { ok: true, result: observe((await tools.render(request.code)).wav) }
        } else if (request?.action === 'preview') {
          reply = { ok: true, result: observe(await tools.preview(request.sound), 0.5) }
        } else throw Error('允许的动作有 preview、check、render、submit')
      } catch (error) {
        signal.throwIfAborted()
        reply = {
          ok: false,
          error: (error instanceof Error ? error.message : '工具调用失败').slice(0, 512),
        }
      }
      history.push({ request, reply })
    }
    throw Error('模型达到轮数上限，尚未提交')
  }
}
