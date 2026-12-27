import { ensure } from './assert.ts'
import { validateStrudelCode, type StrudelTrackSpec } from './dsl.ts'
import { scoreAudio, type AcousticScore } from './score.ts'

export type PublicTrack = Omit<StrudelTrackSpec, 'referenceCode'> & {
  audio: Uint8Array | string
  referenceCode?: string
  practiceOnly?: boolean
}

export interface EarVersion {
  code: string
  audio: Uint8Array | string
  score?: AcousticScore
  effectiveCps?: number
}

export interface EarReplay {
  track: PublicTrack
  versions: EarVersion[]
  final: EarVersion
}

export function assertRenderAllowed(
  track: Pick<StrudelTrackSpec, 'id' | 'renderLimit'>,
  used: number,
) {
  ensure(Number.isSafeInteger(used) && used >= 0, '渲染次数无效')
  ensure(
    used < track.renderLimit,
    `${track.id} 已用完 ${track.renderLimit} 次渲染额度，请整理最终代码提交`,
  )
}

export function checkDraft(track: Pick<StrudelTrackSpec, 'maxChars' | 'maxLines'>, code: string) {
  return validateStrudelCode(code, track)
}

export const gradeAudio = scoreAudio

export async function loadAudio(data: Uint8Array | string): Promise<Uint8Array> {
  if (typeof data !== 'string') return data
  const res = await fetch(data)
  if (!res.ok) throw new Error('无法读取音频 (' + res.status + ')')
  return new Uint8Array(await res.arrayBuffer())
}
