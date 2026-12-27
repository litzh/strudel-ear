import { useEffect, useRef, useState } from 'react'
import {
  AudioLines,
  Check,
  Download,
  FileAudio,
  Headphones,
  LoaderCircle,
  Upload,
} from 'lucide-react'
import { ensure } from '../assert.ts'
import { codeMetrics, STRUDEL_SAMPLE_RATE } from '../dsl.ts'
import { parseStrudel } from '../expression.ts'
import type { PublicTrack } from '../game.ts'
import { encodeWavFromChannels } from '../score.ts'
import {
  createTrack,
  exportAuthor,
  exportChallenge,
  MAX_PACKAGE_BYTES,
  MAX_SECONDS,
  parseAuthor,
  parseChallenge,
  practiceFromWav,
  selfTest,
  validateChallenge,
  type AuthorTrack,
  type Draft,
} from './index.ts'

export interface WorkshopProps {
  initialCode?: string
  bpm?: number
  cycles?: number
  onPlay: (track: PublicTrack, practiceOnly: boolean) => void
}

function download(name: string, content: BlobPart, type = 'application/json') {
  const url = URL.createObjectURL(new Blob([content], { type }))
  const link = document.createElement('a')
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function Preview({ track }: { track: AuthorTrack }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const blob = new Blob([track.audio.slice().buffer], { type: 'audio/wav' })
    const src = URL.createObjectURL(blob)
    setUrl(src)
    return () => URL.revokeObjectURL(src)
  }, [track])
  return (
    <div className="sew-row">
      <audio aria-label="试听目标音乐" controls loop src={url || undefined} />
      <button onClick={() => download(track.id + '.wav', track.audio.slice().buffer, 'audio/wav')}>
        <Download />
        目标 WAV
      </button>
    </div>
  )
}

async function readWave(file: File, bpm: number) {
  ensure(file.size <= 32 * 1024 * 1024, '请选用 32 MiB 以内的 WAV 文件')
  const buffer = await file.arrayBuffer()
  const view = new DataView(buffer)
  // Bound input PCM before handing it to the browser's audio decoder.
  ensure(
    buffer.byteLength >= 44 &&
      view.getUint32(0) === 0x52494646 &&
      view.getUint32(8) === 0x57415645 &&
      view.getUint32(12) === 0x666d7420,
    '请选用 RIFF/WAVE 音频',
  )
  const rate = view.getUint32(24, true)
  const channels = view.getUint16(22, true)
  const bits = view.getUint16(34, true)
  ensure(
    [1, 3].includes(view.getUint16(20, true)) &&
      channels >= 1 &&
      channels <= 2 &&
      [8, 16, 24, 32].includes(bits) &&
      rate >= 8000 &&
      rate <= 192000,
    '请选用单声道或立体声 PCM WAV',
  )
  let pos = 12
  while (pos + 8 <= buffer.byteLength && view.getUint32(pos) !== 0x64617461) {
    const length = view.getUint32(pos + 4, true)
    pos += 8 + length + (length % 2)
  }
  ensure(pos + 8 <= buffer.byteLength, '未找到 WAV 数据')
  const size = view.getUint32(pos + 4, true)
  ensure(
    size + pos + 8 <= buffer.byteLength && size <= (MAX_SECONDS * rate * channels * bits) / 8,
    '音频不完整或超过 60 秒',
  )
  const engine = new OfflineAudioContext(2, 1, STRUDEL_SAMPLE_RATE)
  const audio = await engine.decodeAudioData(buffer)
  ensure(audio.duration <= MAX_SECONDS && audio.duration >= 0.25, '音频须在 0.25～60 秒之间')
  const wav = encodeWavFromChannels(
    audio.getChannelData(0),
    audio.getChannelData(audio.numberOfChannels - 1),
    STRUDEL_SAMPLE_RATE,
  )
  return practiceFromWav(wav, file.name.replace(/\.wav$/i, '').slice(0, 100) || '自选练习', bpm)
}

const beginnings = `stack(
  s("bd ~ bd ~, ~ sd ~ sd, hh*8").gain(0.5),
  note("c2 g1 eb2 bb1").s("bass").gain(0.4)
)`

function fromAuthor(track: AuthorTrack): Draft {
  const {
    id,
    title,
    bpm,
    level,
    maxChars,
    maxLines,
    renderLimit,
    description,
    focus,
    referenceCode,
  } = track
  return {
    id,
    title,
    bpm,
    level,
    maxChars,
    maxLines,
    renderLimit,
    description,
    focus,
    referenceCode,
    cycles: Math.round(track.cps * track.durationSec),
  }
}

const draftKey = 'strudel-ear.workshop.v1'

function restore(fallback: Draft): Draft {
  try {
    const value = sessionStorage.getItem(draftKey)
    if (!value || value.length > 128 * 1024) return fallback
    const saved = JSON.parse(value)
    // Incomplete code and cleared numeric fields are both valid editor drafts.
    for (const key of Object.keys(fallback) as (keyof Draft)[]) {
      if (typeof saved[key] !== typeof fallback[key]) return fallback
    }
    return saved
  } catch {
    return fallback
  }
}

export function Workshop({ initialCode, bpm = 120, cycles = 4, onPlay }: WorkshopProps) {
  const [draft, setDraft] = useState<Draft>(() => {
    const source = initialCode ?? beginnings
    const metrics = codeMetrics(source)
    const seed = {
      id: 'my-track',
      title: '夜行节拍',
      level: 1,
      bpm,
      cycles,
      renderLimit: 8,
      maxChars: Math.max(400, metrics.effectiveChars),
      maxLines: Math.max(20, metrics.lines),
      description: '',
      focus: '',
      referenceCode: source,
    }
    return initialCode === undefined ? restore(seed) : seed
  })
  useEffect(() => {
    try {
      sessionStorage.setItem(draftKey, JSON.stringify(draft))
    } catch {
      // Private browsing or full storage should not block authoring.
    }
  }, [draft])
  const [result, setResult] = useState<Awaited<ReturnType<typeof selfTest>>>()
  const [imported, setImported] = useState<AuthorTrack>()
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const upload = useRef<HTMLInputElement>(null)
  const wavInput = useRef<HTMLInputElement>(null)
  const metrics = codeMetrics(draft.referenceCode)
  const duration = (draft.cycles * 240) / draft.bpm
  const preview = result?.track ?? imported

  function change(update: Partial<Draft>) {
    setError('')
    setResult(undefined)
    setImported(undefined)
    setDraft({ ...draft, ...update })
  }

  async function run(label: string, job: () => void | Promise<void>) {
    setBusy(label)
    setError('')
    try {
      await job()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    } finally {
      setBusy('')
    }
  }

  function loadFile(file?: File, isWav = false) {
    if (!file) return
    void run('正在读取', async () => {
      if (isWav) {
        onPlay(await readWave(file, draft.bpm), true)
        return
      }
      ensure(file.size <= MAX_PACKAGE_BYTES, '请选择 8 MiB 以内的题包')
      const source = await file.text()
      if (JSON.parse(source)?.kind === 'challenge') onPlay(parseChallenge(source), false)
      else {
        const author = parseAuthor(source)
        setDraft(fromAuthor(author))
        setResult(undefined)
        setImported(author)
      }
    })
  }

  function test() {
    void run('正在生成目标并复测', async () => {
      const track = createTrack(draft)
      const { renderStrudelOffline } = await import('../browser-engine.ts')
      const report = await selfTest(track, renderStrudelOffline)
      setImported(undefined)
      setResult(report)
    })
  }

  function numberField(
    key: 'level' | 'bpm' | 'cycles' | 'renderLimit' | 'maxChars' | 'maxLines',
    label: string,
    min: number,
    max: number,
  ) {
    return (
      <label>
        {label}
        <input
          type="number"
          value={draft[key] || ''}
          min={min}
          max={max}
          step={key === 'bpm' ? 'any' : 1}
          onChange={(e) => change({ [key]: Number(e.target.value) })}
        />
      </label>
    )
  }

  let sourceCps: number | undefined
  try {
    sourceCps = parseStrudel(draft.referenceCode).cps
  } catch {
    /* Show the full syntax error on an explicit test, not on every keypress. */
  }

  return (
    <div className="sew-root">
      <div className="sew-row sew-head">
        <h2>出题工坊</h2>
        <input
          hidden
          ref={upload}
          type="file"
          accept=".json,application/json"
          aria-label="选择题包"
          onChange={(e) => {
            loadFile(e.target.files?.[0])
            e.target.value = ''
          }}
        />
        <input
          hidden
          ref={wavInput}
          type="file"
          accept=".wav,audio/wav"
          aria-label="选择 WAV"
          onChange={(e) => {
            loadFile(e.target.files?.[0], true)
            e.target.value = ''
          }}
        />
        <button disabled={!!busy} onClick={() => upload.current?.click()}>
          <Upload />
          导入题包
        </button>
        <button disabled={!!busy} onClick={() => wavInput.current?.click()}>
          <FileAudio />用 WAV 练习
        </button>
      </div>
      <p>作者包可继续编辑，挑战包直接开始盲玩。外部 WAV 仅供练习，沿用下方 BPM，最长 60 秒。</p>
      <div className="sew-layout">
        <fieldset disabled={!!busy}>
          <legend>公开题面</legend>
          <div className="sew-grid">
            <label>
              曲名
              <input
                maxLength={100}
                value={draft.title}
                onChange={(e) => change({ title: e.target.value })}
              />
            </label>
            <label>
              曲目 ID
              <input
                maxLength={64}
                value={draft.id}
                onChange={(e) => change({ id: e.target.value })}
              />
            </label>
          </div>
          <label>
            题目描述
            <textarea
              rows={2}
              placeholder="简述听写任务，不要填入答案"
              maxLength={1000}
              value={draft.description}
              onChange={(e) => change({ description: e.target.value })}
            />
          </label>
          <label>
            考察重点
            <input
              placeholder="如切分节奏、声部平衡"
              maxLength={300}
              value={draft.focus}
              onChange={(e) => change({ focus: e.target.value })}
            />
          </label>
          <div className="sew-grid sew-trio">
            {numberField('level', '难度', 1, 5)}
            {numberField('bpm', 'BPM', 24, 960)}
            {numberField('cycles', '循环数', 1, 16)}
            {numberField('renderLimit', '渲染次数', 1, 100)}
            {numberField('maxChars', '字符上限', 1, 16384)}
            {numberField('maxLines', '行数上限', 1, 1024)}
          </div>
          <p>
            每个循环 4 拍 · {Number.isFinite(duration) ? duration.toFixed(2) : '–'} 秒 · 最长 60 秒
          </p>
        </fieldset>
        <div className="sew-main">
          <fieldset disabled={!!busy}>
            <legend>参考代码</legend>
            <textarea
              className="sew-source"
              rows={8}
              spellCheck={false}
              aria-label="参考代码"
              maxLength={16384}
              value={draft.referenceCode}
              onChange={(e) => change({ referenceCode: e.target.value })}
            />
            {sourceCps !== undefined && Math.abs(sourceCps - draft.bpm / 240) >= 1e-9 && (
              <button onClick={() => change({ bpm: sourceCps! * 240 })}>
                采用代码速度 {Number((sourceCps * 240).toFixed(3))} BPM
              </button>
            )}
            <div className="sew-row">
              <small
                className={
                  metrics.effectiveChars > draft.maxChars || metrics.lines > draft.maxLines
                    ? 'sew-warn'
                    : ''
                }
              >
                {metrics.effectiveChars} / {draft.maxChars} 字符 · {metrics.lines} /{' '}
                {draft.maxLines} 行
              </small>
              <button className="sew-primary" onClick={test}>
                {busy ? <LoaderCircle className="sew-spin" /> : <AudioLines />}
                {busy || '生成目标并自测'}
              </button>
            </div>
          </fieldset>
          {error && (
            <p role="alert" className="sew-warn">
              {error}
            </p>
          )}
          {preview && <Preview track={preview} />}
          {imported && (
            <p>已载入作者包。上方可试听保存的音频，重新自测将按当前代码生成新的目标。</p>
          )}
          {result ? (
            <>
              <div role="status" className="sew-test">
                <strong>
                  <Check />
                  自测 {result.score.total} 分
                </strong>
                <div>
                  音高 {result.score.pitch} · 节奏 {result.score.rhythm} · 音色{' '}
                  {result.score.timbre} · 平衡 {result.score.balance}
                </div>
                <small>
                  {result.events} 个事件 · 峰值 {result.stats.peakDb} dB · RMS {result.stats.rmsDb}{' '}
                  dB
                </small>
                {result.stats.clipping && <p className="sew-warn">可能存在削波，建议降低增益。</p>}
                {result.repeatable && result.score.total < 100 && (
                  <p>两次渲染完全一致。部分频段缺少变化时，声学评分可能低于满分。</p>
                )}
                {!result.repeatable && (
                  <p className="sew-warn">两次渲染的波形不同，请检查随机性。</p>
                )}
              </div>
              <div className="sew-row">
                <button
                  className="sew-primary"
                  onClick={() => onPlay(validateChallenge(result.track), false)}
                >
                  <Headphones />
                  盲玩
                </button>
                <button
                  onClick={() =>
                    download(result.track.id + '.challenge.json', exportChallenge(result.track))
                  }
                >
                  <Download />
                  导出挑战包
                </button>
                <button
                  onClick={() =>
                    download(result.track.id + '.author.json', exportAuthor(result.track))
                  }
                >
                  <Download />
                  导出作者包
                </button>
              </div>
              <p>挑战包只含公开题面与目标 WAV。作者包附参考代码，请单独保管。</p>
            </>
          ) : (
            !imported && <p>两次独立渲染会检验答案的可复现性。完成后可试听、盲玩并导出题包。</p>
          )}
        </div>
      </div>
    </div>
  )
}
