import { existsSync, readFileSync } from 'node:fs'
import { STRUDEL_SAMPLE_RATE } from './dsl.ts'
import { audioStats, parseWav, type AudioStats } from './score.ts'

export function findChromeExecutable() {
  if (process.env.CHROMIUM_BIN && existsSync(process.env.CHROMIUM_BIN))
    return process.env.CHROMIUM_BIN
  for (const candidate of [
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  ]) {
    if (existsSync(candidate)) return candidate
  }
  return undefined
}

export interface StrudelRenderOutput {
  ms: number
  scheduled: number
  wav: Buffer
  stats: AudioStats
}

export interface StrudelRenderer {
  render: (opts: {
    code: string
    durationSec: number
    cps: number
    sampleRate?: number
    timeoutMs?: number
  }) => Promise<StrudelRenderOutput>
  close: () => Promise<void>
}

export async function createStrudelRenderer(): Promise<StrudelRenderer> {
  const bundle = readFileSync(new URL('./harness.js', import.meta.url), 'utf8')
  const html =
    '<!doctype html><meta charset="utf-8"><script>window.process={env:{}};</script><script type="module" src="/harness.js"></script>'
  const origin = 'https://strudel.invalid'
  const { chromium } = await import('playwright')
  const executablePath = findChromeExecutable()
  const browser = await chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    chromiumSandbox: true,
    args: ['--autoplay-policy=no-user-gesture-required'],
  })

  return {
    async render(opts) {
      const page = await browser.newPage({ serviceWorkers: 'block' })
      let timer: ReturnType<typeof setTimeout> | undefined
      try {
        await page.route('**/*', (route) => {
          const url = route.request().url()
          if (url === origin + '/') return route.fulfill({ contentType: 'text/html', body: html })
          if (url === origin + '/harness.js')
            return route.fulfill({ contentType: 'application/javascript', body: bundle })
          return route.abort()
        })
        const timeout = opts.timeoutMs ?? 15000
        const render = async () => {
          await page.goto(origin + '/', { timeout })
          await page.waitForFunction(() => window.__ready === true, null, { timeout })
          return page.evaluate((arg) => window.__renderStrudel!(arg), {
            code: opts.code,
            durationSec: opts.durationSec,
            cps: opts.cps,
            sampleRate: opts.sampleRate ?? STRUDEL_SAMPLE_RATE,
          })
        }
        const res = await Promise.race([
          render(),
          new Promise<never>((_, reject) => {
            timer = setTimeout(() => reject(Error('Strudel 渲染超时')), timeout)
          }),
        ])
        const wav = Buffer.from(res.wavBase64, 'base64')
        const stats = audioStats(parseWav(wav))
        return { ms: res.ms, scheduled: res.scheduled, wav, stats }
      } finally {
        clearTimeout(timer)
        await page.close()
      }
    },
    async close() {
      await browser.close()
    },
  }
}
