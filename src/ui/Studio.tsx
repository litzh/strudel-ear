import { useEffect, useRef, useState } from 'react'
import { Check, CircleCheck, Disc3, History, Music2, Play, Send } from 'lucide-react'
import { codeMetrics } from '../dsl.ts'
import { parseStrudel } from '../expression.ts'
import {
  assertRenderAllowed,
  checkDraft,
  gradeAudio,
  loadAudio,
  type EarReplay,
  type PublicTrack,
} from '../game.ts'
import type { RenderResult } from '../browser-engine.ts'
import type { AcousticScore } from '../score.ts'
import { insertVoice } from './insert.ts'
import { Player } from './Player.tsx'
import {
  EventView,
  Library,
  ScoreBars,
  Sounds,
  type Draft,
  type PianoRollData,
} from './StudioTools.tsx'

export { ScoreBars, Sounds } from './StudioTools.tsx'

export interface StudioProps {
  mode: 'practice' | 'challenge' | 'create'
  track?: PublicTrack
  /** An optional workspace-owned cache of unsaved practice and composition drafts. */
  drafts?: Map<string, Draft>
  initialCode?: string
  initialBpm?: number
  initialCycles?: number
  onAuthor?: (code: string, bpm: number, cycles: number) => void
  onReplay?: (record: EarReplay) => void
}

interface Take extends RenderResult, Draft {
  score?: AcousticScore
}

const starter =
  'stack(\n  s("bd ~ bd ~, ~ sd ~ sd, hh*8").gain(0.55),\n  note("c2 c2 g1 a1").s("bass").gain(0.42)\n)'
const limits = { maxChars: 16384, maxLines: 16384 }

function sameDraft(a: Draft, b: Draft) {
  return a.code === b.code && a.bpm === b.bpm && a.cycles === b.cycles
}

function snapshot({ code, wav, effectiveCps, score }: Take) {
  return { code, audio: wav, effectiveCps, score }
}

function creationTempo({ code, bpm, cycles }: Draft) {
  const cps = parseStrudel(code).cps ?? bpm / 240
  if (
    cps < 0.1 ||
    cps > 4 ||
    !Number.isInteger(cycles) ||
    cycles < 1 ||
    cycles > 16 ||
    cycles / cps > 60
  )
    throw Error('速度须为 24～960 BPM，循环数 1～16，总时长不超过 60 秒')
  return cps
}

export function Studio(props: StudioProps) {
  if (props.mode !== 'create' && !props.track) return <p>请选择曲目</p>
  if (props.mode === 'challenge' && props.track?.practiceOnly) return <p>此曲目仅供练习</p>
  return <Session key={props.mode + '/' + props.track?.id} {...props} />
}

function Session({
  mode,
  track: source,
  drafts,
  initialCode,
  initialBpm,
  initialCycles,
  onAuthor,
  onReplay,
}: StudioProps) {
  const live = mode === 'create'
  const challenge = mode === 'challenge'
  const track = live ? undefined : source
  const draftKey = challenge ? undefined : live ? 'create' : 'practice/' + track?.id
  const [draft, edit] = useState<Draft>(
    () =>
      (draftKey && initialCode === undefined ? drafts?.get(draftKey) : undefined) ?? {
        code:
          initialCode ??
          (track?.demo && !challenge ? track.referenceCode : undefined) ??
          (live ? starter : 'setcpm(' + track!.bpm + '/4)\n' + starter),
        bpm: track?.bpm ?? initialBpm ?? 120,
        cycles: initialCycles ?? 4,
      },
  )
  useEffect(() => {
    if (draftKey) drafts?.set(draftKey, draft)
  }, [draftKey, drafts, draft])
  const [takes, setTakes] = useState<Take[]>([])
  const [current, setCurrent] = useState<Take>()
  const [verified, setVerified] = useState<Draft & PianoRollData>()
  const [target, setTarget] = useState<Uint8Array>()
  const [busy, setBusy] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [historyOpen, showHistory] = useState(false)
  const [final, setFinal] = useState<Take>()
  const [retry, reload] = useState(0)
  const editor = useRef<HTMLTextAreaElement>(null)
  const player = useRef<{ unlock: () => Promise<void> }>(null)
  const metrics = codeMetrics(draft.code)
  const over =
    !!track && (metrics.effectiveChars > track.maxChars || metrics.lines > track.maxLines)
  const exhausted = challenge && !!track && takes.length >= track.renderLimit
  const locked = challenge && !!final
  const viewed = verified && sameDraft(verified, draft) ? verified : undefined
  const stale = !current || !sameDraft(current, draft)
  const score = locked ? final.score : current?.score

  useEffect(() => {
    if (!track) return
    let mounted = true
    setTarget(undefined)
    setError('')
    void loadAudio(track.audio)
      .then((bytes) => {
        if (mounted) setTarget(bytes)
      })
      .catch((e) => {
        if (mounted) setError(String(e))
      })
    return () => {
      mounted = false
    }
  }, [track?.audio, retry])

  function restore(take: Take) {
    setCurrent(take)
    setVerified(take)
    edit({ code: take.code, bpm: take.bpm, cycles: take.cycles })
    setError('')
  }

  async function run(action: 'check' | 'render' | 'submit') {
    if (busy || locked) return
    setBusy(true)
    setError('')
    try {
      checkDraft(track ?? limits, draft.code)
      if (action === 'submit') setSubmitting(true)
      if (challenge && action === 'render') assertRenderAllowed(track!, takes.length)
      if (track && !target && action !== 'check') throw Error('请等待目标音频加载完成')
      const cps = track?.cps ?? creationTempo(draft)
      const durationSec = track?.durationSec ?? draft.cycles / cps
      const input = { code: draft.code, cps, durationSec }
      if (live && action === 'render') await player.current?.unlock()
      const { expandInWorker, renderStrudelOffline } = await import('../browser-engine.ts')
      if (action === 'check') {
        const events = await expandInWorker(input)
        setVerified({ ...draft, ...events, durationSec })
        return
      }
      const rendered = await renderStrudelOffline(input)
      const take: Take = { ...draft, ...rendered }
      if (target && (!challenge || action === 'submit'))
        take.score = gradeAudio(target, rendered.wav)
      setCurrent(take)
      setVerified(take)
      if (action === 'submit') setFinal(take)
      else
        setTakes((previous) => {
          const next = [...previous, take]
          // Keep challenge history complete. Limit memory for unbounded sessions.
          return challenge ? next : next.slice(-24)
        })
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      setBusy(false)
      setSubmitting(false)
    }
  }

  function append(snippet: string) {
    const el = editor.current
    if (!el || locked || submitting) return
    const { selectionStart: start, selectionEnd: end } = el
    const next = insertVoice(draft.code, snippet, start, end)
    edit({ ...draft, code: next.code })
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(next.caret, next.caret)
    })
  }

  function author() {
    try {
      checkDraft(limits, draft.code)
      onAuthor?.(draft.code, creationTempo(draft) * 240, draft.cycles)
    } catch (e) {
      setError(String(e))
    }
  }

  function replay(take: Take) {
    if (!target || !track) return
    onReplay?.({
      track: { ...track, audio: target },
      versions: takes.map(snapshot),
      final: snapshot(take),
    })
  }

  const playCps = track?.cps ?? current?.effectiveCps ?? 0.5
  const duration = track?.durationSec ?? current?.durationSec ?? 8
  return (
    <section className="ear-studio" aria-label="音乐工作台">
      <div className="ear-row ear-heading">
        <Disc3 />
        <strong>{track?.title ?? 'Live Coding'}</strong>
        <span className="ear-space" />
        {track ? (
          <>
            <small>
              {track.bpm} BPM · {track.durationSec}s
            </small>
            <b>
              {challenge ? '渲染 ' + takes.length + ' / ' + track.renderLimit : '练习 · 不限渲染'}
            </b>
          </>
        ) : (
          <>
            <label>
              默认 BPM{' '}
              <input
                type="number"
                min="24"
                max="960"
                value={draft.bpm || ''}
                onChange={(e) => edit({ ...draft, bpm: Number(e.target.value) })}
              />
            </label>
            <label>
              Cycles{' '}
              <input
                type="number"
                min="1"
                max="16"
                value={draft.cycles || ''}
                onChange={(e) => edit({ ...draft, cycles: Number(e.target.value) })}
              />
            </label>
          </>
        )}
      </div>
      {track && (
        <small>
          {track.description} {track.focus}
        </small>
      )}
      {live && (
        <Library
          draft={draft}
          load={(work) => {
            edit(work)
            setError('')
          }}
        />
      )}
      {live && (
        <small>
          可使用 setcpm 或 setcps 覆盖默认速度。Ctrl / ⌘ + Enter 运行，修改代码不会打断当前循环。
        </small>
      )}
      {track && !target ? (
        <p>
          {error ? (
            <button onClick={() => reload(retry + 1)}>重新加载目标音乐</button>
          ) : (
            '正在读取目标音乐…'
          )}
        </p>
      ) : (
        <Player
          ref={player}
          target={target}
          version={current}
          durationSec={duration}
          cps={playCps}
          live={live}
        />
      )}
      <div className="ear-layout">
        <div className="ear-edit">
          <div className="ear-row">
            <strong>Strudel</strong>
            <small className={over ? 'ear-warn' : ''}>
              有效字符 {metrics.effectiveChars}
              {track && '/' + track.maxChars}
              {' · '}行数 {metrics.lines}
              {track && '/' + track.maxLines}
            </small>
            <span className="ear-space" />
            <small className={stale ? 'ear-warn' : ''} role="status">
              {stale
                ? current
                  ? '草稿已修改 · 仍播放旧版本'
                  : '尚未渲染'
                : final === current
                  ? '已提交'
                  : '已渲染 · ' + current.ms + ' ms'}
            </small>
          </div>
          <textarea
            aria-label="Strudel 代码编辑器"
            ref={editor}
            spellCheck={false}
            autoCapitalize="off"
            autoComplete="off"
            readOnly={locked || submitting}
            value={draft.code}
            onChange={(e) => {
              edit({ ...draft, code: e.target.value })
              setError('')
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault()
                if (!e.repeat && !exhausted) void run('render')
              }
            }}
          />
          {!locked && (
            <div className="ear-row">
              <button disabled={busy} onClick={() => run('check')}>
                <Check />
                检查
              </button>
              <button
                className="ear-run"
                disabled={busy || exhausted || (!!track && !target)}
                aria-label={mode === 'practice' ? '离线渲染并计算 4 维得分' : undefined}
                onClick={() => run('render')}
              >
                <Play />
                {busy ? '处理中…' : live ? '运行代码' : '渲染试听'}
              </button>
              {challenge && (
                <button disabled={busy || !target} onClick={() => run('submit')}>
                  <Send />
                  提交答案
                </button>
              )}
              {live && onAuthor && (
                <button disabled={busy} onClick={author}>
                  制作挑战题
                </button>
              )}
            </div>
          )}
          {challenge && !locked && (
            <small>仅成功渲染消耗额度。提交当前草稿后揭晓得分，本局结束。</small>
          )}
          {locked && (
            <div className="ear-row">
              <CircleCheck />
              已提交，本局结束 · 最终得分
              {current !== final && <button onClick={() => restore(final)}>查看最终版本</button>}
            </div>
          )}
          {error && <div role="alert">{error}</div>}
          {score && (
            <>
              <ScoreBars score={score} />
              {onReplay && (
                <button onClick={() => replay(locked ? final : current!)}>
                  <History />
                  查看回放
                </button>
              )}
            </>
          )}
          <div className="ear-row">
            <Music2 />
            音符事件
            <small>
              {viewed
                ? viewed.events.length +
                  ' 个 · ' +
                  Number((viewed.effectiveCps * 240).toFixed(2)) +
                  ' BPM · 只读'
                : '检查或渲染后显示草稿的音符'}
            </small>
          </div>
          {viewed && <EventView data={viewed} />}
        </div>
        <aside>
          <div className="ear-row">
            <button aria-pressed={!historyOpen} onClick={() => showHistory(false)}>
              音色库
            </button>
            <button aria-pressed={historyOpen} onClick={() => showHistory(true)}>
              渲染历史 ({takes.length})
            </button>
          </div>
          <div className="ear-list">
            {historyOpen ? (
              <>
                <small>{takes.length ? '选择版本以恢复代码和音频' : '尚无渲染记录'}</small>
                {!challenge && takes.length === 24 && <small>保留最近 24 版</small>}
                {takes
                  .map((take, i) => (
                    <button
                      key={i}
                      disabled={busy}
                      aria-pressed={current === take}
                      onClick={() => restore(take)}
                    >
                      v{i + 1} · {codeMetrics(take.code).effectiveChars} 字符
                      {take.score && ' · ' + take.score.total + ' 分'}
                    </button>
                  ))
                  .reverse()}
              </>
            ) : (
              <>
                <small>{locked ? '试听内置音色' : '点击试听，按 + 叠加声部或替换选区'}</small>
                <Sounds insert={locked ? undefined : append} />
              </>
            )}
          </div>
        </aside>
      </div>
    </section>
  )
}
