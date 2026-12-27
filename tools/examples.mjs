import { writeFileSync, mkdirSync } from 'node:fs'
import { createStrudelRenderer } from '../dist/renderer.js'
import { demoTrack } from '../dist/demo.js'

const dir = new URL('../apps/web/public/', import.meta.url)
mkdirSync(dir, { recursive: true })
const renderer = await createStrudelRenderer()
try {
  for (const [id, code] of [
    ['demo-00', demoTrack.referenceCode],
    [
      'steps',
      'stack(s("bd ~ bd ~, ~ cp ~ cp, hh*8").gain(0.42),note("a1 ~ a1 e2").s("bass").gain(0.33))',
    ],
    [
      'islands',
      'stack(note("<c4 e4 g4 e4> [g4 a4] e4 ~").s("pluck").delay(0.21).gain(0.38),note("<c2 a1> ~ e2 ~").s("bass").gain(0.4),s("bd ~ [bd bd] ~, ~ rim ~ rim").gain(0.45))',
    ],
  ]) {
    const { wav } = await renderer.render({ code, durationSec: 8, cps: 0.5 })
    writeFileSync(new URL(id + '.wav', dir), wav)
  }
} finally {
  await renderer.close()
}
