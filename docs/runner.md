# 独立听音挑战与批量模拟

在 Node.js 24 环境中执行 `npm ci`，确保有可用的 Chrome 或 Chromium。可通过 `CHROMIUM_BIN` 指定浏览器可执行文件，或通过 `npx playwright install chromium` 安装。渲染和评分在本机完成，无需模型密钥即可试跑。

```sh
npm run play -- --out replay.json
npm run batch -- --repeat 3 --workers 2 --out my-series
```

默认策略 `infer` 把目标音乐按循环叠加，比较 16 个位置的能量与高频变化，估计一条底鼓和踩镲节奏。它试听一次，用目标和候选的 RMS 比值校准音量，再提交代码。这是用于演示交互的基础策略，只尝试复现鼓点。

## 题包与回放

工坊导出的挑战包可以直接使用。作者包和仅供练习的外部 WAV 不可用于挑战。省略 `--input` 时，Runner 用内置示范曲生成目标音频。

```sh
npm run play -- --input drum.json --timeout 120 --out drum-replay.json
npm run batch -- --input drum.json --input bass.json --repeat 2 --out comparison
```

- 单局输出渲染次数和最终得分。用 `--out` 保存的 JSON 可在独立网页的回放页面导入，对比各次试听与最终答案。
- 批量按输入顺序编号，重复时从第一首重新开始。并发数默认为 2，可设为 1 至 16，命令行每批最多 100 局。指定 `--out` 会新建目录并依次存储 `001.json` 等成功局的回放和 `summary.json`。输出文件和目录均不覆盖已有内容。
- 单局策略失败后，批处理会继续。汇总列出成功数、失败数、成功局平均分和每局结果。只要有失败，进程退出码就为 1。自动化读取标准输出时可用 `npm run --silent` 去除 npm 日志。

## 自定义本地策略

将下例保存为 `agent.mjs`，执行 `npm run play -- --agent ./agent.mjs`。策略可以将 `tools.track.audio` 和试听返回的 `wav` 交给本机 DSP 工具分析。两者都是包含完整 WAV 文件的 `Uint8Array`。

```js
export default async function agent(tools, signal) {
  const pattern = 's("bd ~ bd ~, ~ sd ~ sd, hh*8")'
  const inspected = await tools.check(pattern)
  signal.throwIfAborted()
  if (!tools.remaining || inspected.effectiveChars + 10 > tools.track.maxChars) return pattern
  const { stats } = await tools.render(pattern)
  return stats.clipping ? pattern + '.gain(0.6)' : pattern
}
```

| 接口 | 用途 |
| --- | --- |
| `tools.track` | 公开题面、目标 WAV、时长、速度和各项限制的副本 |
| `tools.sounds` | 可用音色、说明和示例代码 |
| `await tools.preview('bd')` | 获取 1.5 秒标准音色 WAV，免费 |
| `await tools.check(code)` | 校验代码预算、语法和音符展开，返回计数和实际 CPS，免费 |
| `await tools.render(code)` | 获取 `{wav, stats}`，成功时扣一次，失败可重试 |
| `tools.remaining` | 实时剩余渲染次数 |

一局中逐次等待工具返回。策略返回代码字符串即提交，之后工具关闭，裁判独立复渲染并判分。提交可以采用尚未试听的版本。试听期间不会返回分数。

## 接入模型

`--model` 接受默认导出单轮决策函数的 ESM 文件。适配器接收 `(turn, signal)`，负责调用所选模型并返回一个动作。可先将下列离线示例保存成 `model.mjs`，用 `npm run play -- --model ./model.mjs --mode analysis` 验证完整交互。

```js
export default async function decide(turn, signal) {
  signal.throwIfAborted()
  const code = 's("bd*4, hh*8").gain(0.4)'
  if (turn.history.length === 0) return { action: 'check', code }
  if (turn.history.length === 1 && turn.remaining) return { action: 'render', code }
  return { action: 'submit', code }
}
```

`turn` 含 `track`、`sounds`、`target`、`remaining`、`history`。历史记录按顺序保存 `{ request, reply }`。工具成功时返回 `{ ok: true, result }`，失败时返回 `{ ok: false, error }`。除示例中的三种动作，模型还能返回 `{ action: 'preview', sound: 'bd' }` 试听干声。用所选模型的客户端替换示例决策逻辑即可，将请求的取消信号透传给客户端。

- `--mode analysis` 提供基础音频统计和按周期折叠的 16 步节奏摘要。每步取起始至多 60 毫秒的 RMS 和相邻采样差分 RMS，分别记为 `rms`、`brightness`。
- `--mode audio` 提供 `{ mimeType: 'audio/wav', wavBase64 }`。适配器可将其转成模型的音频输入。目标和试听结果都使用所选格式。
- 每局最多 32 轮决策，默认策略时限 60 秒，含试听等待，最长 3600 秒。单局超时会触发 `signal`。本地策略与模型适配器在同一 Node.js 进程中运行，只加载可信模块。进程隔离、模型凭据和正式成绩采信由宿主管理。

## 作为库使用

```js
import { readFile } from 'node:fs/promises'
import { parseChallenge } from 'strudel-ear/author'
import { modelAgent, play, runBatch } from 'strudel-ear/runner'
import decide from './model.mjs'

const track = parseChallenge(await readFile('drum.json', 'utf8'))
const agent = modelAgent(decide, 'audio')
const replay = await play({ track, agent })
console.log(replay.final.score)
const totals = await runBatch({ tracks: [track, track], agent, workers: 2 },
  row => 'error' in row ? row.error : row.replay.final.score.total)
console.log(totals)
```

`runBatch` 共用浏览器，每局独立计数。第二个参数可在每局完成时按 `(row, index)` 导出或精简结果，返回数组仍按输入顺序排列。省略该参数时保留各局完整回放或错误信息。调用者传入 `renderer` 时需自行关闭。传入的 `signal` 可中止整批。

本机可用 `npm run build && STRUDEL_EAR_TEST_BROWSER=1 node --test tests/runner.test.mjs` 同时检查策略接口、额度、取消、回放和真实浏览器命令行流程。
