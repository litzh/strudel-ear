import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { exportChallenge } from '../dist/author/index.js'
import { demoTrack } from '../dist/demo.js'
import { parseReplay, stringifyReplay } from '../dist/replay.js'
import { analyze, play, modelAgent, runBatch } from '../dist/runner/index.js'
import { audioStats, encodeWavFromChannels, parseWav } from '../dist/score.js'

const samples = Float64Array.from(
  { length: 11025 },
  (_, i) => 0.1 * Math.sin(i / 40) * Math.sin(i / 513),
)
const audio = encodeWavFromChannels(samples, samples, 22050)
const track = {
  ...demoTrack,
  id: 'one',
  demo: false,
  renderLimit: 1,
  durationSec: 0.5,
  bpm: 480,
  cps: 2,
  audio,
  privateKey: 'hidden',
}
const stats = audioStats(parseWav(audio))
const renderer = {
  async render() {
    return { wav: Buffer.from(audio), stats, ms: 5, scheduled: 2 }
  },
}
const code = 's("bd sd")'

test('策略只能看到脱敏副本，试听不返回评分，提交后独立复渲染并产生可导入的回放', async () => {
  let saved,
    calls = 0
  const replay = await play({
    track,
    renderer: {
      async render() {
        if (++calls === 1) throw Error('渲染失败')
        return renderer.render()
      },
    },
    async agent(tools) {
      saved = tools
      assert.equal(tools.track.referenceCode, undefined)
      assert.equal(tools.track.privateKey, undefined)
      tools.track.audio.fill(0)
      tools.track.renderLimit = 8
      tools.track.maxChars = 9999
      tools.sounds.length = 0
      await assert.rejects(tools.check('s("bd")'.repeat(250)), /字符/)
      await assert.rejects(tools.check('s("missing")'), /音色/)
      await assert.rejects(tools.preview('ghost'), /音色/)
      assert.equal((await tools.check(code)).events, 2)
      await assert.rejects(tools.render(code), /渲染失败/)
      assert.equal(tools.remaining, 1)
      assert.equal((await tools.preview('bd')).length, audio.length)
      const first = tools.render(code)
      await assert.rejects(tools.render(code), /等待/)
      const output = await first
      assert.deepEqual(Object.keys(output).sort(), ['stats', 'wav'])
      output.wav.fill(0)
      assert.equal(tools.remaining, 0)
      await assert.rejects(tools.render(code), /用完/)
      return 's("hh*4")'
    },
  })
  assert.equal(calls, 4)
  await assert.rejects(saved.check(code), /结束/)
  assert.deepEqual(replay.track.audio, audio)
  assert.deepEqual(replay.versions[0].audio, audio)
  assert.equal(replay.versions.length, 1)
  assert.equal(replay.versions[0].score, undefined)
  assert.equal(replay.final.code, 's("hh*4")')
  const recovered = parseReplay(stringifyReplay(replay))
  assert.deepEqual(recovered.final.score, replay.final.score)
})

test('模型适配器支持离线分析与音频输入，错误可恢复且只在成功后计费', async () => {
  for (const mode of ['analysis', 'audio']) {
    const agent = modelAgent(({ track, target, history, remaining }, signal) => {
      assert.equal(signal.aborted, false)
      assert.equal('referenceCode' in track, false)
      assert.equal('audio' in track, false)
      if (mode === 'audio') assert.equal(target.wavBase64, Buffer.from(audio).toString('base64'))
      else assert.equal(target.levels.length, 16)
      assert.equal(remaining, history.length < 3 ? 1 : 0)
      if (!history.length) return { action: 'check', code: 'invalid()' }
      if (history.length === 1) {
        assert.equal(history[0].reply.ok, false)
        return { action: 'preview', sound: 'bd' }
      }
      const result = history.at(-1).reply.result
      assert.equal('score' in result, false)
      assert.deepEqual(
        result,
        mode === 'analysis' && history.length === 2 ? analyze(audio, 0.5) : target,
      )
      return { action: history.length === 2 ? 'render' : 'submit', code }
    }, mode)
    assert.equal((await play({ track, renderer, agent })).final.code, code)
  }
  const endless = modelAgent(() => ({ action: 'preview', sound: 'bd' }), 'analysis', 1)
  await assert.rejects(play({ track, renderer, agent: endless }), /轮数/)
})

test('批量策略隔离错误、限制并发、保留顺序并支持取消和超时', async () => {
  let active = 0,
    peak = 0
  const tracks = ['a', 'b', 'c'].map((id) => ({ ...track, id }))
  const results = await runBatch({
    tracks,
    workers: 2,
    renderer,
    async agent({ track }) {
      active++
      peak = Math.max(active, peak)
      await new Promise((resolve) => setTimeout(resolve, track.id === 'a' ? 30 : 5))
      active--
      if (track.id === 'b') throw Error('模型错误')
      return code
    },
  })
  assert.equal(peak, 2)
  assert.deepEqual(
    results.map((r) => r.id),
    ['a', 'b', 'c'],
  )
  assert.match(results[1].error, /模型错误/)
  assert.equal(results[2].replay.versions.length, 0)
  await assert.rejects(runBatch({ tracks, renderer, workers: 0 }), /并发/)
  const cancel = new AbortController()
  await assert.rejects(
    runBatch({
      tracks,
      renderer,
      signal: cancel.signal,
      agent() {
        cancel.abort(Error('中断'))
        return new Promise(() => {})
      },
    }),
    /中断/,
  )
  let timed
  await assert.rejects(
    play({
      track,
      renderer,
      timeout: 0.03,
      agent(_, signal) {
        timed = signal
        return new Promise(() => {})
      },
    }),
    /超时/,
  )
  assert.equal(timed.aborted, true)
})

test('默认推断策略只试听一次，错误的最终答案不会进入评分', async () => {
  const replay = await play({ track, renderer })
  assert.equal(replay.versions.length, 1)
  assert.match(replay.final.code, /gain/)
  await assert.rejects(play({ track, renderer, agent: () => 'fetch()' }), /禁止/)
  await assert.rejects(play({ track: { ...track, practiceOnly: true }, renderer }), /练习/)
})

const cli = fileURLToPath(new URL('../dist/runner/cli.js', import.meta.url))
const run = (cwd, ...args) =>
  execFileSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })

test('命令行拒绝错误选项，提供命令帮助', () => {
  assert.match(run(undefined, 'play', '--help'), /--model/)
  assert.throws(() => run(undefined, 'play', '--workers', '1'), /batch/)
  assert.throws(() => run(undefined, 'batch', '--repeat', '101'), /100/)
  assert.throws(() => run(undefined, 'play', '--model', 'a', '--agent', 'b'), /只能选一个/)
})

test(
  'Chromium 实测 CLI 读取工坊题包、导入策略、批量导出独立回放',
  { skip: process.env.STRUDEL_EAR_TEST_BROWSER !== '1' },
  (t) => {
    const dir = mkdtempSync(join(tmpdir(), 'ear-runner-'))
    t.after(() => rmSync(dir, { recursive: true, force: true }))
    writeFileSync(join(dir, 'challenge.json'), exportChallenge(track))
    writeFileSync(
      join(dir, 'local.mjs'),
      'export default async ({render}) => { await render(\'s("bd")\'); return \'s("hh")\' }',
    )
    writeFileSync(
      join(dir, 'model.mjs'),
      "export default ({target}) => ({action:'submit', code: target.wavBase64 ? 's(\"sd\")' : ''})",
    )
    const single = JSON.parse(
      run(dir, 'play', '--input', 'challenge.json', '--agent', 'local.mjs', '--out', 'one.json'),
    )
    assert.equal(single.renders, 1)
    assert.equal(parseReplay(readFileSync(join(dir, 'one.json'), 'utf8')).final.code, 's("hh")')
    const batch = JSON.parse(
      run(
        dir,
        'batch',
        '--input',
        'challenge.json',
        '--repeat',
        '2',
        '--model',
        'model.mjs',
        '--mode',
        'audio',
        '--out',
        'series',
      ),
    )
    assert.equal(batch.completed, 2)
    assert.equal(
      parseReplay(readFileSync(join(dir, 'series/002.json'), 'utf8')).final.code,
      's("sd")',
    )
  },
)
