import type { StrudelTrackSpec } from './dsl.ts'

export const demoTrack: StrudelTrackSpec = {
  id: 'demo-00',
  title: '示范曲 · 晴空节拍',
  level: 1,
  demo: true,
  bpm: 120,
  cps: 0.5,
  durationSec: 8,
  renderLimit: 6,
  maxChars: 420,
  maxLines: 20,
  description:
    '公开示范曲（附完整参考代码与目标音频），用于校准速度、音色库响度基准与 Strudel 写法。',
  focus: '基础四拍鼓组 + 合成贝斯 + 电钢和弦',
  referenceCode: `setcpm(120/4)
stack(
  s("bd ~ bd ~, ~ sd ~ sd, hh*8").gain(0.55),
  note("c2 c2 g1 a1").s("bass").gain(0.42),
  note("<[c4,e4,g4] [g3,b3,d4] [a3,c4,e4] [f3,a3,c4]>").s("epiano").gain(0.36)
)`,
}
