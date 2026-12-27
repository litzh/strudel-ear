import { memo, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from 'react'
import { Download, Pause, Play, Repeat, SkipBack } from 'lucide-react'
import { parseWav, waveformPeaks, type AcousticScore } from '../score.ts'
import { Transport, type Clip, type Region } from './transport.ts'

export function downloadWav(wav: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([wav.slice().buffer], { type: 'audio/wav' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name + '.wav'
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

const Wave = memo(function Wave({ wav }: { wav: Uint8Array }) {
  const peaks = useMemo(() => waveformPeaks(parseWav(wav)), [wav])
  return (
    <div className="se-wave" aria-hidden="true">
      {peaks.map((v, i) => (
        <span key={i} style={{ height: Math.max(5, v * 100) + '%' }} />
      ))}
    </div>
  )
})

interface PlayerProps {
  target?: Uint8Array
  version?: { wav: Uint8Array; score?: AcousticScore; effectiveCps?: number }
  durationSec: number
  cps: number
  live?: boolean
  ref?: Ref<{ unlock: () => Promise<void> }>
}

const seconds = (v: number) => v.toFixed(2) + 's'

export function Player({ target, version, durationSec, cps, live = false, ref }: PlayerProps) {
  const [transport] = useState(() => new Transport())
  const [clock, setClock] = useState(() => transport.read())
  const [side, setSide] = useState<'a' | 'b'>(target ? 'a' : 'b')
  const [loop, setLoop] = useState(true)
  const [region, setRegion] = useState<Region>()
  const [drag, setDrag] = useState<Region>()
  const [error, setError] = useState('')
  const deck = useRef<HTMLDivElement>(null)
  const anchor = useRef<number | undefined>(undefined)
  const a = useMemo(() => (target ? { wav: target, cps } : undefined), [target, cps])
  const b = useMemo(
    () => (version ? { wav: version.wav, cps: version.effectiveCps ?? cps } : undefined),
    [version?.wav, version?.effectiveCps, cps],
  )
  const active = side === 'a' ? a : b
  const span = drag ?? region
  const cycles = Math.max(1, Math.round(durationSec * cps))
  const pct = (s: number) => Math.min(100, (100 * s) / durationSec) + '%'

  useImperativeHandle(ref, () => ({ unlock: () => transport.unlock() }), [transport])
  useEffect(() => () => transport.close(), [transport])
  useEffect(() => {
    if (!clock.playing) return
    let id = 0
    function tick() {
      const next = transport.read()
      setClock(next)
      if (next.playing) id = requestAnimationFrame(tick)
    }
    id = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(id)
  }, [clock.playing, transport])

  useEffect(() => {
    setRegion(undefined)
    setSide(a ? 'a' : 'b')
    transport.pause(0)
    setClock(transport.read())
  }, [a, transport])

  function move(
    clip: Clip | undefined,
    pos = transport.read().position,
    range = region,
    repeat = loop,
  ) {
    if (transport.read().playing && clip) transport.play(clip, repeat, range, pos)
    else transport.pause(pos)
    setClock(transport.read())
  }

  useEffect(() => {
    if (!b) return
    setSide('b')
    if (!live) {
      move(b)
      return
    }
    let mounted = true
    void transport
      .unlock()
      .then(() => {
        if (!mounted) return
        transport.live(b)
        setClock(transport.read())
      })
      .catch((e) => mounted && setError(String(e)))
    return () => {
      mounted = false
    }
    // Switching a version is the only operation that schedules a Live update.
  }, [b, live, transport])

  async function toggle() {
    if (!active) return
    setError('')
    try {
      if (transport.read().playing) transport.pause()
      else {
        await transport.unlock()
        transport.play(active, loop, region)
      }
      setClock(transport.read())
    } catch (e) {
      setError(String(e))
    }
  }

  function select(next: 'a' | 'b') {
    const selected = next === 'a' ? a : b
    if (!selected || side === next) return
    setSide(next)
    move(selected)
  }

  useEffect(() => {
    if (!a || !b) return
    const press = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey || e.repeat || e.defaultPrevented) return
      if ((e.target as Element)?.closest?.('input,textarea,select,[contenteditable]')) return
      if (
        document.querySelectorAll('.ear-deck').length > 1 &&
        !deck.current?.contains(document.activeElement)
      )
        return
      if (e.key.toLowerCase() === 'a') select('a')
      if (e.key.toLowerCase() === 'b') select('b')
    }
    window.addEventListener('keydown', press)
    return () => window.removeEventListener('keydown', press)
  }, [a, b, side, loop, region])

  function resetRegion(pos = transport.read().position) {
    setRegion(undefined)
    if (active && transport.read().playing) transport.play(active, loop, undefined, pos)
    else transport.pause(pos)
    setClock(transport.read())
  }

  function time(e: React.PointerEvent<HTMLDivElement>) {
    const rect = e.currentTarget.getBoundingClientRect()
    return durationSec * Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width))
  }

  function range(e: React.PointerEvent<HTMLDivElement>): Region | undefined {
    const start = anchor.current
    const end = time(e)
    if (live || start == null || Math.abs(end - start) < 0.06) return
    return [Math.min(start, end), Math.max(start, end)]
  }

  return (
    <div className="ear-deck" ref={deck}>
      <div className="ear-row">
        <button
          aria-label="回到开头"
          title="回到开头"
          disabled={!active}
          onClick={() => move(active, region?.[0] ?? 0)}
        >
          <SkipBack />
        </button>
        <button
          className="ear-run"
          disabled={!active}
          aria-label={clock.playing ? '暂停' : '播放'}
          onClick={toggle}
        >
          {clock.playing ? <Pause /> : <Play />}
        </button>
        <button
          disabled={live}
          aria-pressed={loop}
          title="循环播放"
          aria-label="循环播放"
          onClick={() => {
            setLoop(!loop)
            move(active, undefined, region, !loop)
          }}
        >
          <Repeat />
        </button>
        <span className="ear-time">
          {seconds(clock.position)} / {seconds(durationSec)}
        </span>
        {region && <button onClick={() => resetRegion()}>取消选区</button>}
        <span className="ear-space" />
        {target && (
          <button onClick={() => downloadWav(target, 'target')}>
            <Download />
            目标 WAV
          </button>
        )}
        {version && (
          <button onClick={() => downloadWav(version.wav, 'strudel-ear')}>
            <Download />
            导出 WAV
          </button>
        )}
      </div>
      <div className="ear-transport">
        <div className="ear-channels">
          {a && (
            <button
              aria-pressed={side === 'a'}
              aria-label="A · 目标原曲"
              onClick={() => select('a')}
            >
              A · 原曲
            </button>
          )}
          <button
            aria-pressed={side === 'b'}
            disabled={!b}
            aria-label={
              live
                ? 'Live Coding'
                : 'B · 我的渲染' + (version?.score ? ' (' + version.score.total + ' 分)' : '')
            }
            onClick={() => select('b')}
          >
            {live ? 'Live' : 'B · 复现'}
          </button>
        </div>
        <div className="ear-timeline">
          <div className="ear-cycles">
            {Array.from({ length: Math.min(64, cycles) }, (_, i) => (
              <button
                key={i}
                disabled={!active}
                title={'定位 cycle ' + (i + 1)}
                style={{ left: pct(i / cps), width: pct(1 / cps) }}
                onClick={() => resetRegion(i / cps)}
              >
                {i + 1}
              </button>
            ))}
          </div>
          <div
            className="ear-waves"
            style={{ backgroundSize: pct(1 / cps) + ' 100%' }}
            onPointerDown={(e) => {
              if (!active || !e.isPrimary || e.button !== 0) return
              anchor.current = time(e)
              e.currentTarget.setPointerCapture(e.pointerId)
            }}
            onPointerMove={(e) => {
              if (anchor.current != null) setDrag(range(e))
            }}
            onPointerCancel={() => {
              anchor.current = undefined
              setDrag(undefined)
            }}
            onPointerUp={(e) => {
              if (anchor.current == null) return
              const selection = range(e)
              if (selection) {
                setRegion(selection)
                setLoop(true)
                move(active, selection[0], selection, true)
              } else resetRegion(time(e))
              anchor.current = undefined
              setDrag(undefined)
            }}
          >
            {a && <Wave wav={a.wav} />}
            {b ? (
              <Wave wav={b.wav} />
            ) : (
              <div className="ear-empty-wave">{live ? '运行代码开始循环' : '等待首次渲染'}</div>
            )}
            {span && (
              <i
                className="ear-selection"
                style={{ left: pct(span[0]), width: pct(span[1] - span[0]) }}
              />
            )}
            <i className="ear-cursor" style={{ left: pct(clock.position) }} />
          </div>
        </div>
      </div>
      <small role="status">
        {clock.queued
          ? '新版本将在下一个 cycle 生效'
          : live
            ? '点击时间轴定位 · 运行修改后在下一循环接入'
            : span
              ? '选区 ' + seconds(span[0]) + ' – ' + seconds(span[1])
              : '点击定位 · 拖选片段循环 · 编辑器外按 A / B 同步切换'}
      </small>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
