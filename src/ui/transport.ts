import { parseWav } from '../score.ts'

export type Region = readonly [number, number]
export interface Clip {
  wav: Uint8Array
  cps: number
}

export function nextCycle(position: number, fromCps: number, toCps: number, duration: number) {
  // Allow enough time for the browser to schedule an audio quantum.
  const cycle = Math.floor((position + 0.025) * fromCps) + 1
  const phase = cycle % Math.max(1, Math.round(duration * toCps))
  return { delay: cycle / fromCps - position, offset: phase / toCps }
}

interface Voice {
  source: AudioBufferSourceNode
  clip: Clip
  at: number
  offset: number
  region: Region
  loop: boolean
}

function cursor(v: Voice, now: number) {
  const [a, b] = v.region
  const elapsed = Math.max(0, now - v.at) + v.offset - a
  return a + (v.loop ? elapsed % (b - a) : Math.min(elapsed, b - a))
}

// All playback including Live Coding uses one audio clock. setTimeout and animation
// frames are deliberately not used for note or buffer scheduling.
export class Transport {
  private ctx?: AudioContext
  private buffers = new WeakMap<Uint8Array, AudioBuffer>()
  private current?: Voice
  private pending?: Voice
  private paused = 0

  async unlock() {
    this.ctx ??= new AudioContext()
    if (this.ctx.state === 'suspended') await this.ctx.resume()
  }

  private bufferFor(clip: Clip) {
    const ctx = this.ctx!
    let buffer = this.buffers.get(clip.wav)
    if (!buffer) {
      const decoded = parseWav(clip.wav)
      buffer = ctx.createBuffer(2, decoded.frames, decoded.sampleRate)
      buffer.getChannelData(0).set(decoded.left)
      buffer.getChannelData(1).set(decoded.right)
      this.buffers.set(clip.wav, buffer)
    }
    return buffer
  }

  private makeVoice(clip: Clip, at: number, offset: number, loop: boolean, range?: Region) {
    const ctx = this.ctx!
    const buffer = this.bufferFor(clip)
    const region: Region = range ?? [0, buffer.duration]
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.loop = loop
    source.loopStart = region[0]
    source.loopEnd = region[1]
    source.connect(ctx.destination)
    source.onended = () => source.disconnect()
    if (offset < region[0] || offset >= region[1]) offset = region[0]
    source.start(at, offset)
    if (!loop) source.stop(at + region[1] - offset)
    return { source, clip, region, loop, offset, at }
  }

  read() {
    const now = this.ctx?.currentTime ?? 0
    if (this.pending && now >= this.pending.at) {
      this.current = this.pending
      this.pending = undefined
    }
    if (this.current && !this.current.loop && cursor(this.current, now) >= this.current.region[1]) {
      this.paused = this.current.region[0]
      this.current = undefined
    }
    return {
      position: this.current ? cursor(this.current, now) : this.paused,
      playing: Boolean(this.current),
      queued: Boolean(this.pending),
    }
  }

  pause(position = this.read().position) {
    this.current?.source.stop()
    this.pending?.source.stop()
    this.current = this.pending = undefined
    this.paused = position
  }

  play(clip: Clip, loop: boolean, range?: Region, position = this.read().position) {
    const voice = this.makeVoice(clip, this.ctx!.currentTime, position, loop, range)
    this.pause()
    this.current = voice
  }

  live(clip: Clip) {
    const duration = this.bufferFor(clip).duration
    const { position } = this.read()
    if (!this.current) return this.play(clip, true, undefined, 0)
    const { delay, offset } = nextCycle(position, this.current.clip.cps, clip.cps, duration)
    const at = this.ctx!.currentTime + delay
    const voice = this.makeVoice(clip, at, offset, true)
    this.pending?.source.stop()
    this.current.source.stop(at)
    this.pending = voice
  }

  close() {
    this.pause(0)
    void this.ctx?.close()
    this.ctx = undefined
  }
}
