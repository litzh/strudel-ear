import { Worker } from 'node:worker_threads'
import type { checkStrudelSyntax, PatternInput } from './pattern.ts'

export async function checkPattern(input: PatternInput, timeoutMs = 4000, cancel?: AbortSignal) {
  cancel?.throwIfAborted()
  const signal = AbortSignal.any([...(cancel ? [cancel] : []), AbortSignal.timeout(timeoutMs)])
  const worker = new Worker(new URL('./check.worker.js', import.meta.url), {
    workerData: input,
    resourceLimits: { maxOldGenerationSizeMb: 64, maxYoungGenerationSizeMb: 8 },
    env: {},
    execArgv: [],
    stdout: true,
    stderr: true,
  })
  try {
    return await new Promise<ReturnType<typeof checkStrudelSyntax>>((resolve, reject) => {
      signal.addEventListener('abort', () => reject(Error('模式展开已取消或超时')), { once: true })
      worker.once('error', () => reject(Error('模式展开失败或超出内存上限')))
      worker.once('exit', () => reject(Error('模式展开意外中断')))
      worker.once('message', (result) =>
        result.error ? reject(Error(result.error)) : resolve(result),
      )
    })
  } finally {
    await worker.terminate()
  }
}
