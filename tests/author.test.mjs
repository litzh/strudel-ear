import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createTrack,
  validateChallenge,
  exportAuthor,
  exportChallenge,
  parseAuthor,
  parseChallenge,
  selfTest,
  practiceFromWav,
  parseTrackObject,
  trackObject,
} from '../dist/author/index.js'
import { encodeWavFromChannels } from '../dist/score.js'

const draft = {
  id: 'night-02',
  title: '夜航',
  description: '复现打击乐',
  focus: '节奏',
  level: 2,
  bpm: 240,
  cycles: 1,
  maxChars: 30,
  maxLines: 2,
  renderLimit: 3,
  referenceCode: 's("bd*4") // private-note',
}
const spec = createTrack(draft)
function tone(frames = 22050, gain = 0.5) {
  const samples = Float32Array.from(
    { length: frames },
    (_, i) =>
      gain *
      (Math.sin(i / 18) * Math.cos(i / 500) +
        0.6 * Math.sin(i / 2.9) * Math.cos(i / 1000) +
        0.4 * Math.sin(i / 1.1) * Math.cos(i / 200)),
  )
  return encodeWavFromChannels(samples, samples, 22050)
}
const track = { ...spec, audio: tone() }

test('作者包保留代码，公开题包只携带允许的题面字段和目标音频', () => {
  const extra = { ...track, demo: true, answer: 'secret', hidden: { foo: 1 } }
  const secret = exportAuthor(extra)
  assert.deepEqual(parseAuthor(secret), track)
  const packet = exportChallenge(extra)
  assert.doesNotMatch(packet, /private-note|referenceCode|"answer"|"hidden"|"demo"/)
  const { referenceCode, ...visible } = track
  assert.deepEqual(parseChallenge(packet), visible)
  assert.deepEqual(validateChallenge(extra), visible)
  assert.throws(() => parseChallenge(secret))
  assert.throws(() => parseAuthor(packet))
})

test('拒绝隐藏字段、版本错配、非法 ID、错误采样格式、静音及超额源代码', () => {
  const packet = JSON.parse(exportChallenge(track))
  const raw = packet.track
  for (const patch of [
    { referenceCode: 's("bd")' },
    { id: '../other' },
    { level: 0 },
    { bpm: 120 },
    { cps: '1' },
    { durationSec: -5 },
    { renderLimit: 2.5 },
    { practiceOnly: true },
    { wavBase64: 'https://example.invalid/wav' },
  ]) {
    assert.throws(() => parseChallenge(JSON.stringify({ ...packet, track: { ...raw, ...patch } })))
  }
  assert.throws(() => parseChallenge(JSON.stringify({ ...packet, version: 100 })))
  assert.throws(() => parseChallenge(JSON.stringify({ ...packet, protocol: 'other' })))
  assert.throws(() => parseChallenge(JSON.stringify({ ...packet, extra: {} })))
  const damaged = tone()
  damaged[24] = 0
  assert.throws(() => exportChallenge({ ...track, audio: damaged }), /PCM/)
  assert.throws(() => exportChallenge({ ...track, audio: tone(22050, 0) }), /静音/)
  assert.throws(() => exportChallenge({ ...track, audio: track.audio.slice(0, -4) }), /时长/)
  assert.throws(() =>
    parseAuthor(
      JSON.stringify({ ...JSON.parse(exportAuthor(track)), referenceCode: 'globalThis.x' }),
    ),
  )
  assert.throws(() => createTrack({ ...draft, maxChars: 1 }), /字符/)
  assert.throws(() => createTrack({ ...draft, referenceCode: 'setcps(2)\ns("bd")' }), /速度/)
  assert.throws(() => createTrack({ ...draft, cycles: 8, bpm: 24 }), /时长/)
  assert.throws(() => createTrack({ ...draft, cycles: 1.5 }), /循环/)
})

test('外部 WAV 在回放中保留练习限制，禁止转为挑战题', () => {
  const practice = practiceFromWav(track.audio, '外部', 240)
  assert.equal(practice.practiceOnly, true)
  assert.deepEqual(parseTrackObject(trackObject(practice)), practice)
  assert.throws(() => validateChallenge(practice), /练习/)
  assert.throws(() => exportChallenge(practice), /练习/)
  assert.throws(() => exportAuthor({ ...practice, referenceCode: draft.referenceCode }), /练习/)
  const uneven = practiceFromWav(tone(22222), '非整拍')
  assert.deepEqual(parseTrackObject(trackObject(uneven)), uneven)
})

test('自测独立渲染两次，展示四维得分并标记音频变化', async () => {
  let calls = 0
  const stable = await selfTest(spec, async (input) => {
    calls++
    assert.equal(input.code, spec.referenceCode)
    assert.equal(input.durationSec, 1)
    assert.equal(input.cps, 1)
    return { wav: tone(), scheduled: 4 }
  })
  assert.equal(calls, 2)
  assert.equal(stable.repeatable, true)
  assert.equal(stable.events, 4)
  for (const axis of ['pitch', 'rhythm', 'balance', 'timbre', 'total'])
    assert.ok(stable.score[axis] >= 99)
  const varied = await selfTest(spec, async () => ({
    wav: tone(22050, calls++ % 2 ? 0.1 : 0.5),
    scheduled: 4,
  }))
  assert.equal(varied.repeatable, false)
  assert.ok(varied.score.total < stable.score.total)
  await assert.rejects(
    selfTest(spec, async () => ({ wav: track.audio, scheduled: 2001 })),
    /事件/,
  )
})
