import { Activity, useState } from 'react'
import { createRoot } from 'react-dom/client'
import {
  AudioLines,
  Headphones,
  History,
  SquareTerminal,
  PanelsTopLeft,
  FileUp,
} from 'lucide-react'
import {
  demoTrack,
  type PublicTrack,
  type EarReplay,
  parseReplay,
  replayMaxBytes,
} from '../../src/index.ts'
import { Studio, Replay, Workshop, type StudioDraft } from '../../src/ui/index.ts'
import { parseChallenge, MAX_PACKAGE_BYTES } from '../../src/author/index.ts'
import '../../src/ui/style.css'
import './style.css'

const modes = [
  ['play', '听音挑战', Headphones],
  ['create', '自由创作', SquareTerminal],
  ['author', '出题工坊', PanelsTopLeft],
  ['replay', '对局回放', History],
] as const
type Page = (typeof modes)[number][0]
const { demo, referenceCode, ...defaults } = demoTrack
const songs: PublicTrack[] = [
  { ...demoTrack, audio: './demo-00.wav' },
  {
    ...defaults,
    id: 'steps',
    title: '脚步声',
    description: '跟着底鼓和拍手声，找出低音出现的位置。',
    focus: '',
    audio: './steps.wav',
  },
  {
    ...defaults,
    id: 'islands',
    title: '小岛来信',
    level: 2,
    renderLimit: 8,
    description: '分辨四个循环里的拨弦旋律，留意延迟带来的回声。',
    focus: '',
    audio: './islands.wav',
  },
]

function Import({ label, onFile }: { label: string; onFile: (file: File) => void }) {
  return (
    <label className="app-import">
      <FileUp size={16} />
      {label}
      <input
        type="file"
        accept=".json,application/json"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) onFile(file)
          e.target.value = ''
        }}
      />
    </label>
  )
}

function App() {
  const [page, go] = useState<Page>('play')
  const [drafts] = useState(() => new Map<string, StudioDraft>())
  const [song, setSong] = useState(songs[0])
  const [revision, reset] = useState(0)
  const [challenge, setChallenge] = useState(false)
  const [error, setError] = useState('')
  const [replayId, refresh] = useState(0)
  const [record, save] = useState<EarReplay>()
  const [work, setWork] = useState<{ initialCode: string; bpm: number; cycles: number }>()
  function select(p: Page) {
    setError('')
    if (p !== 'author') setWork(undefined)
    go(p)
  }
  function play(track: PublicTrack, practiceOnly: boolean) {
    setSong(track)
    setChallenge(!practiceOnly)
    reset((n) => n + 1)
    select('play')
  }
  function replay(data: EarReplay) {
    save(data)
    select('replay')
    refresh((n) => n + 1)
  }
  async function open(file: File, kind: 'song' | 'replay') {
    try {
      if (file.size > (kind === 'song' ? MAX_PACKAGE_BYTES : replayMaxBytes))
        throw Error('文件过大')
      const text = await file.text()
      if (kind === 'song') play(parseChallenge(text), false)
      else replay(parseReplay(text))
    } catch (e) {
      setError(String(e))
    }
  }
  return (
    <>
      <header>
        <div className="app-bar">
          <h1>
            <span>
              <AudioLines size={24} />
            </span>
            Strudel Ear
          </h1>
          <nav aria-label="工作区">
            {modes.map(([p, name, Icon]) => (
              <button
                key={p}
                aria-current={p === page ? 'page' : undefined}
                onClick={() => select(p)}
              >
                <Icon size={17} />
                {name}
              </button>
            ))}
          </nav>
        </div>
      </header>
      <main>
        {error && <p role="alert">{error}</p>}
        <Activity mode={page === 'play' ? 'visible' : 'hidden'}>
          <div className="app-controls">
            <label>
              曲库{' '}
              <select
                aria-label="选择曲目"
                value={songs.indexOf(song)}
                onChange={(e) => play(songs[Number(e.target.value)], !challenge)}
              >
                {songs.map((s, i) => (
                  <option value={i} key={s.id}>
                    {s.demo ? '示范' : 'Lv.' + s.level} · {s.title.replace('示范曲 · ', '')}
                  </option>
                ))}
                {!songs.includes(song) && <option value={-1}>导入 · {song.title}</option>}
              </select>
            </label>
            <Import label="导入挑战包" onFile={(file) => void open(file, 'song')} />
            <div className="app-mode">
              <button aria-pressed={!challenge} onClick={() => setChallenge(false)}>
                练习
              </button>
              <button
                disabled={song.practiceOnly}
                aria-pressed={challenge}
                onClick={() => setChallenge(true)}
              >
                限次挑战
              </button>
            </div>
            <button
              onClick={() => {
                if (!challenge) drafts.delete('practice/' + song.id)
                reset((n) => n + 1)
              }}
            >
              重新开始
            </button>
          </div>
          <Studio
            key={revision}
            drafts={songs.includes(song) ? drafts : undefined}
            track={song}
            mode={challenge ? 'challenge' : 'practice'}
            onReplay={replay}
          />
        </Activity>
        {page === 'create' && (
          <Studio
            mode="create"
            drafts={drafts}
            onAuthor={(initialCode, bpm, cycles) => {
              setWork({ initialCode, bpm, cycles })
              select('author')
            }}
          />
        )}
        {page === 'author' && <Workshop {...work} onPlay={play} />}
        {page === 'replay' && (
          <>
            <div className="app-controls">
              <h2>{record?.track.title ?? '对局回放'}</h2>
              <Import label="打开回放" onFile={(file) => void open(file, 'replay')} />
            </div>
            {record ? (
              <Replay key={replayId} record={record} />
            ) : (
              <div className="app-empty">
                <History size={42} />
                <p>打开由玩家或 AI 导出的回放，逐版试听音乐、对照代码。</p>
                <button onClick={() => select('play')}>去听音挑战</button>
              </div>
            )}
          </>
        )}
      </main>
    </>
  )
}
createRoot(document.getElementById('root')!).render(<App />)
