import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { checkPattern } from '../dist/check.js'
import {
  checkDraft,
  assertRenderAllowed,
  gradeAudio,
  demoTrack,
  STRUDEL_SOUNDS,
  parseReplay,
  stringifyReplay,
} from '../dist/index.js'
import { checkStrudelSyntax } from '../dist/pattern.js'
import { encodeWavFromChannels } from '../dist/score.js'

test('整套音色与受限表达式均由同一解析器展开', async () => {
  assert.equal(STRUDEL_SOUNDS.length, 22)
  for (const { previewCode } of STRUDEL_SOUNDS)
    assert.ok(checkStrudelSyntax(previewCode, 1.5, 0.5).events > 0)
  for (const code of [
    'fetch("foo")',
    'import("x")',
    's("bd");s("hh")',
    's("hh").foo()',
    'while(true){}',
    'samples("https://example.org")',
  ])
    assert.throws(() => checkDraft(demoTrack, code))
  const input = { code: demoTrack.referenceCode, cps: 0.5, durationSec: 8 }
  const result = await checkPattern(input)
  assert.equal(result.effectiveCps, 0.5)
  assert.ok(result.events > 20)
  await assert.rejects(checkPattern({ ...input, code: 's("invalid")' }), /内置音色/)
  await assert.rejects(checkPattern(input, 4000, AbortSignal.abort()), /abort/i)
  assert.throws(() => assertRenderAllowed(demoTrack, demoTrack.renderLimit))
})

test('示范曲自比、静音和历史回放按音频重新判分', () => {
  const wav = readFileSync(new URL('../apps/web/public/demo-00.wav', import.meta.url))
  const silence = new Float32Array(8 * 22050)
  assert.equal(gradeAudio(wav, wav).total, 100)
  assert.equal(gradeAudio(wav, encodeWavFromChannels(silence, silence, 22050)).total, 0)
  const text = stringifyReplay({
    track: { ...demoTrack, audio: wav },
    versions: [],
    final: { audio: wav, code: demoTrack.referenceCode },
  })
  const saved = JSON.parse(text)
  assert.equal(saved.track.referenceCode, undefined)
  saved.final.score = { total: 7 }
  assert.equal(parseReplay(JSON.stringify(saved)).final.score.total, 100)
  saved.final.code = 'unknownMusic("bd")'
  assert.throws(() => parseReplay(JSON.stringify(saved)))
  saved.final = { code: 's("bd")', audio: 'https://example.org' }
  assert.throws(() => parseReplay(JSON.stringify(saved)))
})
