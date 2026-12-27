#!/usr/bin/env node
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { parseChallenge } from '../author/index.ts'
import { createStrudelRenderer } from '../renderer.ts'
import { stringifyReplay } from '../replay.ts'
import { createDemo, modelAgent, play, runBatch, type Agent } from './index.ts'

const help = `strudel-ear play | batch [选项]
  --input path       工坊导出的挑战包，缺省使用示范曲，batch 可多次指定
  --agent path       可信本地 ESM 策略，默认使用离线鼓点推断
  --model path       可信本地 ESM 单轮模型适配器，与 --agent 互斥
  --mode analysis|audio    模型输入为节奏摘要或 WAV，默认 analysis
  --timeout N        每局策略时限秒数，默认 60
  --repeat N         batch 循环次数，默认 1，整批最多 100 局
  --workers N        batch 并发数，默认 2
  --out path         play 写入单个回放文件，batch 写入新目录，均不覆盖
  不指定 --out 时只向标准输出写入成绩摘要。`

async function loadFunction(path: string) {
  const fn: unknown = (await import(pathToFileURL(resolve(path)).href)).default
  if (typeof fn !== 'function') throw Error('本地 ESM 文件须默认导出函数')
  return fn
}

async function main() {
  const {
    values: args,
    positionals: [command, ...extra],
  } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: 'boolean', short: 'h' },
      input: { type: 'string', multiple: true },
      agent: { type: 'string' },
      model: { type: 'string' },
      mode: { type: 'string' },
      timeout: { type: 'string' },
      repeat: { type: 'string' },
      workers: { type: 'string' },
      out: { type: 'string' },
    },
  })
  if (args.help || process.argv.length === 2) return console.log(help)
  if (!['play', 'batch'].includes(command) || extra.length) throw Error(help)
  const files = args.input ?? []
  const single = command === 'play'
  if (single && (args.repeat !== undefined || args.workers !== undefined || files.length > 1))
    throw Error('play 只接受单个题包，--repeat 和 --workers 仅供 batch 使用')
  const repeat = Number(args.repeat ?? 1)
  const workers = Number(args.workers ?? 2)
  const timeout = Number(args.timeout ?? 60)
  if (!Number.isSafeInteger(repeat) || repeat < 1 || repeat * Math.max(1, files.length) > 100)
    throw Error('整批须为 1 到 100 局')
  if (!Number.isFinite(timeout) || timeout <= 0 || timeout > 3600)
    throw Error('单曲时限应大于 0 秒且不超过 3600 秒')
  if (!Number.isSafeInteger(workers) || workers < 1 || workers > 16)
    throw Error('并发数须为 1 到 16 的整数')
  if (args.agent !== undefined && args.model !== undefined)
    throw Error('--agent 和 --model 只能选一个')
  if (args.mode !== undefined && !args.model) throw Error('--mode 需与 --model 一起使用')
  let agent: Agent | undefined
  if (args.agent !== undefined) agent = (await loadFunction(args.agent)) as Agent
  if (args.model !== undefined) {
    const mode = args.mode ?? 'analysis'
    if (mode !== 'audio' && mode !== 'analysis') throw Error('--mode 只接受 audio 或 analysis')
    const decide = await loadFunction(args.model)
    agent = modelAgent((turn, signal) => decide(turn, signal), mode)
  }
  const inputs = []
  for (const file of files) inputs.push(parseChallenge(await readFile(file, 'utf8')))

  const renderer = await createStrudelRenderer()
  try {
    const base = inputs.length ? inputs : [await createDemo(renderer)]
    const options = { agent, timeout, renderer }
    if (single) {
      const replay = await play({ ...options, track: base[0] })
      if (args.out !== undefined) await writeFile(args.out, stringifyReplay(replay), { flag: 'wx' })
      console.log(
        JSON.stringify({
          id: replay.track.id,
          renders: replay.versions.length,
          score: replay.final.score,
        }),
      )
      return
    }
    const folder = args.out
    if (folder !== undefined) await mkdir(folder)
    const tracks = Array.from({ length: repeat }, () => base).flat()
    const file = (i: number) => String(i + 1).padStart(3, '0') + '.json'
    let completed = 0
    const rows = await runBatch({ ...options, tracks, workers }, async (row, index) => {
      if (folder !== undefined && 'replay' in row)
        await writeFile(join(folder, file(index)), stringifyReplay(row.replay), { flag: 'wx' })
      console.error(
        '[' + ++completed + '/' + tracks.length + ']',
        row.id,
        'error' in row ? row.error : row.replay.final.score!.total,
      )
      return 'error' in row
        ? row
        : {
            id: row.id,
            renders: row.replay.versions.length,
            score: row.replay.final.score!,
            ...(folder !== undefined && { replay: file(index) }),
          }
    })
    const scores = rows.flatMap((row) => ('error' in row ? [] : [row.score.total]))
    const summary = JSON.stringify(
      {
        completed: scores.length,
        failed: rows.length - scores.length,
        mean: scores.length
          ? Number((scores.reduce((a, b) => a + b) / scores.length).toFixed(1))
          : null,
        rows,
      },
      null,
      2,
    )
    if (folder !== undefined) await writeFile(join(folder, 'summary.json'), summary, { flag: 'wx' })
    console.log(summary)
    if (scores.length !== rows.length) process.exitCode = 1
  } finally {
    await renderer.close()
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : '执行失败')
  process.exitCode = 1
})
