import { useEffect, useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { type EarReplay, loadAudio } from '../game.ts'
import { stringifyReplay } from '../replay.ts'
import { Player } from './Player.tsx'
import { ScoreBars } from './StudioTools.tsx'

function useAudio(src: string | Uint8Array): { bytes?: Uint8Array; error?: string } {
  const [clip, setClip] = useState<{ src: string; bytes?: Uint8Array; error?: string }>()
  useEffect(() => {
    if (typeof src !== 'string') return
    let current = true
    loadAudio(src)
      .then((bytes) => {
        if (current) setClip({ src, bytes })
      })
      .catch((e) => {
        if (current) setClip({ src, error: String(e) })
      })
    return () => {
      current = false
    }
  }, [src])
  if (typeof src !== 'string') return { bytes: src }
  return clip?.src === src ? clip : {}
}

// Match unchanged lines in order. Limit memory for code containing many short comments.
export function lineChanges(before: string, after: string) {
  const a = before.split('\n'),
    b = after.split('\n')
  if (a.length * b.length > 500000) return '- ' + a.join('\n- ') + '\n+ ' + b.join('\n+ ')
  const n = b.length + 1
  const table = new Uint16Array((a.length + 1) * n)
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      table[i * n + j] =
        a[i] === b[j]
          ? 1 + table[(i + 1) * n + j + 1]
          : Math.max(table[(i + 1) * n + j], table[i * n + j + 1])
  const lines = []
  let i = 0,
    j = 0
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      lines.push('  ' + a[i++])
      j++
    } else if (j === b.length || (i < a.length && table[(i + 1) * n + j] >= table[i * n + j + 1]))
      lines.push('- ' + a[i++])
    else lines.push('+ ' + b[j++])
  }
  return lines.join('\n')
}

export function Replay({ record }: { record: EarReplay }) {
  const { track, versions, final } = record
  const [index, select] = useState(versions.length)
  const [diff, toggleDiff] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const current = versions[index] ?? final
  const prev = versions[index - 1]
  const code = useMemo(
    () => (diff && prev ? lineChanges(prev.code, current.code) : current.code),
    [current, prev, diff],
  )
  const target = useAudio(track.audio)
  const clip = useAudio(current.audio)
  async function save() {
    setBusy(true)
    setError('')
    try {
      const load = async (v: typeof final) => ({ ...v, audio: await loadAudio(v.audio) })
      const text = stringifyReplay({
        track: { ...track, audio: await loadAudio(track.audio) },
        versions: await Promise.all(versions.map(load)),
        final: await load(final),
      })
      const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
      const a = document.createElement('a')
      a.download = track.id + '.replay.json'
      a.href = url
      a.click()
      setTimeout(() => URL.revokeObjectURL(url), 1000)
    } catch (e) {
      setError(String(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="ear-studio ear-replay" aria-label={track.title + ' 回放'}>
      <div className="ear-replay-list">
        {versions.map((_, i) => (
          <button key={i} aria-pressed={i === index} onClick={() => select(i)}>
            v{i + 1}
          </button>
        ))}
        <button aria-pressed={index === versions.length} onClick={() => select(versions.length)}>
          最终提交
        </button>
        <button className="ear-replay-export" disabled={busy} onClick={save}>
          <Download size={15} /> {busy ? '准备中' : '导出回放'}
        </button>
      </div>
      {error && <p role="alert">{error}</p>}
      {target.error || clip.error ? (
        <p role="alert">{target.error || clip.error}</p>
      ) : target.bytes && clip.bytes ? (
        <Player
          target={target.bytes}
          version={{ ...current, wav: clip.bytes }}
          durationSec={track.durationSec}
          cps={track.cps}
        />
      ) : (
        <p role="status">加载音频中…</p>
      )}
      {current.score && <ScoreBars score={current.score} />}
      <div className="ear-replay-list">
        <strong>{current === final ? '最终代码' : '版本 ' + (index + 1)}</strong>
        {prev && (
          <button aria-pressed={diff} onClick={() => toggleDiff(!diff)}>
            与上一版比较
          </button>
        )}
      </div>
      <pre>{code}</pre>
    </section>
  )
}
