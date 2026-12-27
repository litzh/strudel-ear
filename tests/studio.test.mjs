import test from 'node:test'
import assert from 'node:assert/strict'
import { encodeWavFromChannels } from '../dist/score.js'
import { Transport } from '../dist/ui/transport.js'

function clip(cps = 0.5, duration = 8) {
  const channel = new Float32Array(22050 * duration)
  return { wav: encodeWavFromChannels(channel, channel, 22050), cps }
}

// Keep the audio clock deterministic so the assertions cover the exact instant
// of the switch, independently of page load or JavaScript timer latency.
async function player(t) {
  const sources = []
  let ctx
  globalThis.AudioContext = class {
    currentTime = 0
    constructor() {
      ctx = this
    }
    createBuffer(_channels, frames, rate) {
      return { duration: frames / rate, getChannelData: () => new Float32Array(frames) }
    }
    createBufferSource() {
      const source = {
        start(at, offset) {
          this.at = at
          this.offset = offset
        },
        stop(at = ctx.currentTime) {
          this.stopTime = at
        },
        connect() {},
      }
      sources.push(source)
      return source
    }
    close() {}
  }
  const transport = new Transport()
  await transport.unlock()
  t.after(() => {
    transport.close()
    delete globalThis.AudioContext
  })
  return { sources, ctx, transport }
}

test('Live Coding keeps playing and replaces a pending update at the next cycle', async (t) => {
  const { sources, ctx, transport } = await player(t)
  transport.live(clip())
  ctx.currentTime = 1.25
  transport.live(clip(1, 4))
  assert.equal(sources[0].stopTime, 2)
  assert.equal(sources[1].at, 2)
  assert.equal(sources[1].offset, 1)
  ctx.currentTime = 1.5
  transport.live(clip(1, 4))
  assert.equal(sources[1].stopTime, 1.5)
  assert.equal(sources[2].at, 2)
  assert.deepEqual(transport.read(), { playing: true, queued: true, position: 1.5 })
  ctx.currentTime = 2.125
  assert.deepEqual(transport.read(), { playing: true, queued: false, position: 1.125 })
  ctx.currentTime = 4.75
  transport.live(clip())
  assert.equal(sources[3].at, 5)
  assert.equal(sources[3].offset, 0)
  transport.pause()
  ctx.currentTime = 6
  assert.deepEqual(transport.read(), { playing: false, queued: false, position: 3.75 })
  assert.equal(sources[3].stopTime, 4.75)
})

test('A/B, pause and resume preserve the selected loop and time position', async (t) => {
  const { sources, ctx, transport } = await player(t)
  const a = clip(),
    b = clip()
  transport.play(a, true, [1, 4])
  ctx.currentTime = 5
  assert.equal(transport.read().position, 3)
  transport.play(b, true, [1, 4])
  assert.equal(sources[1].offset, 3)
  assert.equal(sources[1].loopStart, 1)
  assert.equal(sources[1].loopEnd, 4)
  ctx.currentTime = 6
  transport.pause()
  ctx.currentTime = 9
  transport.play(b, false, [1, 4])
  assert.equal(sources[2].offset, 1)
  assert.equal(sources[2].stopTime, 12)
  ctx.currentTime = 12
  assert.deepEqual(transport.read(), { playing: false, queued: false, position: 1 })
})

import { insertVoice } from '../dist/ui/insert.js'
import { parseStrudel } from '../dist/expression.js'

test('adding a sound preserves tempo, comments and valid stacks, while a selection is replaced directly', () => {
  const snippet = 's("sd")'
  let code = 'setcpm(120/4)\ns("bd") // original'
  for (let i = 0; i < 3; i++) {
    code = insertVoice(code, snippet, 0, 0).code
    assert.equal(parseStrudel(code).cps, 0.5)
    assert.ok(code.endsWith('// original'))
  }
  assert.equal(code.match(/stack/g).length, 1)
  assert.equal(insertVoice('s("bd")', snippet, 0, 7).code, snippet)
  assert.equal(insertVoice('stack(', snippet, 6, 6).code, 'stack(' + snippet)
})
