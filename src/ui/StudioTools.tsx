import { useEffect, useRef, useState } from 'react'
import { Plus, Save, Volume2 } from 'lucide-react'
import { STRUDEL_SOUNDS, type StrudelSoundSpec } from '../dsl.ts'
import type { AcousticScore } from '../score.ts'
import type { RenderResult } from '../browser-engine.ts'
import { Transport } from './transport.ts'

export function ScoreBars({ score }: { score: AcousticScore }) {
  const rows = [
    ['总分', score.total],
    ['和声与旋律 (30%)', score.pitch],
    ['节奏与拍点 (25%)', score.rhythm],
    ['音色与调制 (30%)', score.timbre],
    ['平衡与声场 (15%)', score.balance],
  ] as const
  return (
    <div className="ear-scores">
      {rows.map(([label, value], index) => (
        <div className={'se-score-row' + (!index ? ' main' : '')} key={label}>
          <span>{label}</span>
          <meter value={value} max="100" aria-label={label} />
          <b>{value.toFixed(1)}</b>
        </div>
      ))}
    </div>
  )
}

export function Sounds({ insert }: { insert?: (code: string) => void }) {
  const [player] = useState(() => new Transport())
  const samples = useRef(new Map<string, Uint8Array>())
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const mounted = useRef(false)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
      player.close()
    }
  }, [player])

  async function preview({ id, previewCode }: StrudelSoundSpec) {
    setError('')
    setBusy(id)
    try {
      await player.unlock()
      let wav = samples.current.get(id)
      if (!wav) {
        const { renderStrudelOffline } = await import('../browser-engine.ts')
        wav = (await renderStrudelOffline({ code: previewCode, durationSec: 1.5, cps: 0.5 })).wav
        samples.current.set(id, wav)
      }
      if (mounted.current) player.play({ wav, cps: 0.5 }, false, undefined, 0)
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy('')
    }
  }

  return (
    <div className="ear-sounds">
      {error && <p role="alert">{error}</p>}
      {STRUDEL_SOUNDS.map((s) => (
        <div key={s.id} className="se-sound-card">
          <button
            title={s.description}
            aria-label={'试听 ' + s.id}
            disabled={!!busy}
            onClick={() => preview(s)}
          >
            <Volume2 />
            <b>{s.id}</b>
            {busy === s.id ? '生成中…' : s.label.split(' ')[0]}
          </button>
          {insert ? (
            <button
              title={s.previewCode}
              aria-label={'插入 ' + s.id}
              onClick={() => insert(s.previewCode)}
            >
              <Plus />
            </button>
          ) : (
            <>
              <small>{s.description}</small>
              <code>{s.previewCode}</code>
            </>
          )}
        </div>
      ))}
    </div>
  )
}

export interface PianoRollData {
  events: RenderResult['events']
  durationSec: number
  effectiveCps: number
}

export function EventView({ data }: { data: PianoRollData }) {
  const lanes = new Map<string, RenderResult['events']>()
  for (const event of data.events) {
    const { s = 'sine', note, freq } = event.value
    const label = [s, note ?? freq].filter((v) => v != null).join(' · ')
    if (!lanes.has(label)) lanes.set(label, [])
    lanes.get(label)!.push(event)
  }
  const percent = (sec: number) => (100 * sec) / data.durationSec + '%'
  return (
    <div className="ear-roll" aria-label="只读音符事件">
      {[...lanes].map(([label, events]) => (
        <div key={label}>
          <small title={label}>{label}</small>
          <div style={{ backgroundSize: percent(1 / data.effectiveCps) + ' 100%' }}>
            {events.map(({ time, duration }, i) => (
              <i
                key={i}
                title={label + ' · ' + time.toFixed(3) + 's · 时长 ' + duration.toFixed(3) + 's'}
                style={{
                  left: percent(time),
                  width: percent(Math.min(duration, data.durationSec - time)),
                }}
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  )
}

export interface Draft {
  code: string
  bpm: number
  cycles: number
}

const libraryKey = 'strudel-ear:works:v1'
type Work = Draft & { title: string }

export function Library({ draft, load }: { draft: Draft; load: (draft: Draft) => void }) {
  const [works, setWorks] = useState<Work[]>([])
  const [title, setTitle] = useState('')
  const [message, setMessage] = useState('')
  useEffect(() => {
    try {
      const data = JSON.parse(localStorage.getItem(libraryKey) ?? '[]') as Work[]
      setWorks(
        data.filter(
          (w) =>
            typeof w?.title === 'string' &&
            typeof w.code === 'string' &&
            Number.isInteger(w.cycles) &&
            Number.isFinite(w.bpm),
        ),
      )
    } catch {
      setMessage('无法读取本地作品')
    }
  }, [])
  function save() {
    const name = title.trim() || '作品 ' + (works.length + 1)
    if (works.some((w) => w.title === name) && !confirm('覆盖同名作品「' + name + '」？')) return
    try {
      const next = [{ ...draft, title: name }, ...works.filter((w) => w.title !== name)]
      localStorage.setItem(libraryKey, JSON.stringify(next))
      setTitle(name)
      setWorks(next)
      setMessage('已保存到此浏览器')
    } catch {
      setMessage('保存失败，请检查浏览器存储权限与剩余空间')
    }
  }
  return (
    <div className="ear-row">
      <input
        aria-label="作品名"
        placeholder="输入作品名"
        maxLength={64}
        value={title}
        onChange={(e) => {
          setTitle(e.target.value)
          setMessage('')
        }}
      />
      <button onClick={save}>
        <Save />
        保存作品
      </button>
      <select
        aria-label="打开作品"
        value=""
        disabled={!works.length}
        onChange={(e) => {
          const work = works[Number(e.target.value)]
          if (work && confirm('载入「' + work.title + '」并替换当前草稿？')) {
            setTitle(work.title)
            setMessage('')
            load(work)
          }
        }}
      >
        <option value="" disabled>
          本地作品 ({works.length})
        </option>
        {works.map((w, i) => (
          <option value={i} key={w.title}>
            {w.title}
          </option>
        ))}
      </select>
      <small role="status">{message}</small>
    </div>
  )
}
