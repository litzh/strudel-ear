import { validateChallenge } from '../author/index.ts'
import { checkPattern } from '../check.ts'
import { STRUDEL_SAMPLE_RATE, STRUDEL_SOUNDS } from '../dsl.ts'
import { demoTrack } from '../demo.ts'
import {
  assertRenderAllowed,
  checkDraft,
  gradeAudio,
  type EarReplay,
  type EarVersion,
  type PublicTrack,
} from '../game.ts'
import { createStrudelRenderer, type StrudelRenderer } from '../renderer.ts'
import { infer, type Agent, type Instruments } from './agent.ts'

export * from './agent.ts'

type Renderer = Pick<StrudelRenderer, 'render'>

export interface PlayOptions {
  track?: PublicTrack
  agent?: Agent
  /** A shared renderer stays owned by its caller. */
  renderer?: Renderer
  signal?: AbortSignal
  /** Total strategy time in seconds, including auditions. */
  timeout?: number
}

export async function createDemo(renderer: Renderer): Promise<PublicTrack> {
  const { referenceCode: code, ...track } = demoTrack
  const { wav } = await renderer.render({ code, cps: track.cps, durationSec: track.durationSec })
  return { ...track, audio: new Uint8Array(wav) }
}

async function challenge(
  input: PublicTrack,
  renderer: Renderer,
  { agent = infer, signal, timeout = 60 }: PlayOptions,
): Promise<EarReplay> {
  signal?.throwIfAborted()
  if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 3600)
    throw Error('单曲时限应大于 0 秒且不超过 3600 秒')
  const data = validateChallenge(input)
  const track = { ...data, audio: new Uint8Array(data.audio) }
  const { durationSec, cps } = track
  const versions: EarVersion[] = []
  const controller = new AbortController()
  const cancel = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal
  const expired = Error('单曲策略执行超时')
  const deadline = performance.now() + timeout * 1000
  const timer = setTimeout(() => controller.abort(expired), timeout * 1000)
  const { promise, reject } = Promise.withResolvers<never>()
  const stopped = () => reject(cancel.reason)
  cancel.addEventListener('abort', stopped, { once: true })
  const active = () => {
    cancel.throwIfAborted()
    if (performance.now() > deadline) throw expired
  }
  async function inspect(code: string, stop?: AbortSignal) {
    const metrics = checkDraft(track, code)
    return { ...metrics, ...(await checkPattern({ code, durationSec, cps }, 4000, stop)) }
  }
  // Only one action can be in flight. A rejected/failed call does not spend a credit.
  let busy = false
  async function action<T>(fn: () => Promise<T>) {
    active()
    if (busy) throw Error('请等待上一次工具调用结束')
    busy = true
    try {
      const result = await fn()
      active()
      return result
    } finally {
      busy = false
    }
  }
  const tools: Instruments = {
    track: structuredClone(track),
    sounds: structuredClone(STRUDEL_SOUNDS),
    get remaining() {
      return track.renderLimit - versions.length
    },
    preview: (id) =>
      action(async () => {
        const sound = STRUDEL_SOUNDS.find((s) => s.id === id)
        if (!sound) throw Error('未知内置音色')
        const result = await renderer.render({
          code: sound.previewCode,
          durationSec: 1.5,
          cps: 0.5,
        })
        return new Uint8Array(result.wav)
      }),
    check: (code) => action(() => inspect(code, cancel)),
    render: (code) =>
      action(async () => {
        assertRenderAllowed(track, versions.length)
        const { effectiveCps } = await inspect(code, cancel)
        active()
        const { wav, stats } = await renderer.render({
          code,
          durationSec,
          cps,
          sampleRate: STRUDEL_SAMPLE_RATE,
        })
        active()
        versions.push({ code, audio: new Uint8Array(wav), effectiveCps })
        return { wav: new Uint8Array(wav), stats: { ...stats } }
      }),
  }

  let code: string
  try {
    code = await Promise.race([Promise.resolve().then(() => agent(tools, cancel)), promise])
    active()
    if (busy) throw Error('提交前请等待所有工具调用结束')
  } finally {
    clearTimeout(timer)
    cancel.removeEventListener('abort', stopped)
    controller.abort(Error('本局已结束'))
  }

  // Freeze first. The final answer need not match an earlier audition, and
  // is always rendered again even if it does.
  signal?.throwIfAborted()
  const { effectiveCps } = await inspect(code, signal)
  signal?.throwIfAborted()
  const { wav } = await renderer.render({ code, durationSec, cps, sampleRate: STRUDEL_SAMPLE_RATE })
  signal?.throwIfAborted()
  const score = gradeAudio(track.audio, wav)
  return { track, versions, final: { code, effectiveCps, audio: new Uint8Array(wav), score } }
}

async function withRenderer<T>(existing: Renderer | undefined, task: (r: Renderer) => Promise<T>) {
  if (existing) return task(existing)
  const renderer = await createStrudelRenderer()
  try {
    return await task(renderer)
  } finally {
    await renderer.close()
  }
}

export async function play(options: PlayOptions = {}) {
  options.signal?.throwIfAborted()
  return withRenderer(options.renderer, async (renderer) =>
    challenge(options.track ?? (await createDemo(renderer)), renderer, options),
  )
}

export type BatchResult = { id: string } & ({ replay: EarReplay } | { error: string })
export interface BatchOptions extends Omit<PlayOptions, 'track'> {
  tracks: readonly PublicTrack[]
  workers?: number
}

type Collector<T> = (row: BatchResult, index: number) => Promise<T> | T
export function runBatch(options: BatchOptions): Promise<BatchResult[]>
export function runBatch<T>(options: BatchOptions, collect: Collector<T>): Promise<T[]>
export async function runBatch<T>(
  { tracks, workers = 2, ...options }: BatchOptions,
  collect?: Collector<T>,
) {
  if (!Number.isSafeInteger(workers) || workers < 1 || workers > 16)
    throw Error('并发数须为 1 到 16 的整数')
  if (!tracks.length) throw Error('请提供至少一首挑战曲')
  const failed = new AbortController()
  const signal = options.signal ? AbortSignal.any([options.signal, failed.signal]) : failed.signal
  signal.throwIfAborted()
  return withRenderer(options.renderer, async (renderer) => {
    const results: (BatchResult | T)[] = new Array(tracks.length)
    let next = 0
    async function worker() {
      while (next < tracks.length) {
        signal.throwIfAborted()
        const i = next++
        const { id } = tracks[i]
        let row: BatchResult
        try {
          row = { id, replay: await challenge(tracks[i], renderer, { ...options, signal }) }
        } catch (err) {
          signal.throwIfAborted()
          row = { id, error: (err instanceof Error ? err.message : '挑战失败').slice(0, 512) }
        }
        results[i] = collect ? await collect(row, i) : row
      }
    }
    await Promise.all(
      Array.from({ length: Math.min(workers, tracks.length) }, () =>
        worker().catch((err) => failed.abort(err)),
      ),
    )
    signal.throwIfAborted()
    return results
  })
}
