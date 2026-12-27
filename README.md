# Strudel Ear

用一段 Strudel 代码复现听到的音乐。可以自己听写、即兴创作、制作题目，也可以让 AI 尝试同一段音乐，再逐版回听它的修改过程。

## 直接玩

使用 Node.js 24 或更高版本，在本仓库运行以下命令，打开终端显示的本地地址。

```sh
npm ci
npm run dev
```

建议使用 Chrome 或 Chromium。Web 应用在浏览器里离线合成，音色库无需联网。运行 `npm run build:web` 会生成可由静态文件服务器托管的 `apps/web/dist/`。浏览器模块和音频需要通过 HTTP 加载。

- **听音挑战**有一首附参考代码的示范曲和两首练习曲。先在「晴空节拍」点击「渲染试听」，再试着删掉一条声部比较分数。点击波形定位，拖选片段循环，按 A 或 B 在同一位置切换原曲和自己的版本。光标在编辑框内时快捷键让给编辑器。
- **自由创作**支持 Live Coding。按 Ctrl 或 ⌘ 加 Enter 开始循环。下一次运行先在后台合成新片段，再沿用同一音频时钟，在下一个可用的 cycle 边界按新速度衔接。编辑、语法错误和渲染失败都不会中断当前循环。可以保存到浏览器本地作品库，导出 WAV，或直接制作挑战题。
- **[出题工坊](docs/author.md)** 可调整速度、循环数、难度和限制，生成目标音频并重复渲染自测。作者包保留参考代码，挑战包只含公开题面和目标 WAV。外部 WAV 仅作练习。
- **对局回放**可打开网页或命令行生成的 JSON。各版本包含代码和音频，支持 A/B 试听、查看相邻版本的代码差异和导出。导入时从音频重算最终分数。回放文件上限 128 MiB。

## 编写音乐

```js
setcpm(120/4)
stack(
  s("bd ~ bd ~, ~ sd ~ sd, hh*8").gain(0.45),
  note("c2 c2 g1 a1").s("bass").gain(0.35)
)
```

每个 cycle 按四拍计，120 BPM 对应 30 cycles/min。编辑器里的加号可以直接叠加音色或替换选区。点击「检查」会展开当前草稿，按声部和音高显示只读事件，包括时间与时长。不会显示目标答案的事件。

支持 [Strudel](https://strudel.cc/) 的受限模式表达式、22 个本地音色与一组效果器。可用 `setcpm` 或 `setcps` 声明速度，最后写一个模式表达式。解析器拒绝任意 JavaScript、手写循环、底层 Web Audio 访问和远程采样。表达式最多展开 2,000 个事件。详见[表达式支持范围](src/expression.ts)和[音色及用法](src/dsl.ts)。

## 一局挑战

| 操作 | 练习 | 限次挑战 |
| --- | --- | --- |
| 监听原曲、回听、试听干声、检查 | 免费 | 免费 |
| 成功渲染 | 不限，即时显示四维分数 | 消耗一次，仅供试听 |
| 渲染失败 | 保留上一版 | 不计次数 |
| 最终提交 | 随时继续修改 | 独立重渲染、给分并锁定本局 |

可以在额度用完后修改再提交。自由创作和练习保留最近 24 次渲染，挑战保留本局全部成功试听。网页挑战用于本地体验，重新开始会重置额度。正式比赛应由宿主持久化并强制执行限制。

评分沿用 `strudel-ear-2`，用 22,050 Hz 双声道 16 位 PCM 对照目标 WAV。在 ±28 ms 内对齐后，按音高 30%、节奏 25%、音色 30%、平衡 15% 合成得分。参考代码只用于出题，评分只比较音频。

## AI 与批量模拟

Node 端通过 Playwright 启动 Chromium。可指定 `CHROMIUM_BIN` 或用 `npx playwright install chromium` 安装浏览器。

```sh
npm run play -- --out replay.json
npm run batch -- --repeat 3 --workers 2 --out my-series
```

默认使用本地鼓点估计策略，无需 API 密钥。可提供可信的本地策略，或通过 `--model` 适配接收音频或信号分析摘要的模型。开发者自行提供模型连接和凭据。详见 [Runner 文档](docs/runner.md)。本地策略运行在当前 Node 进程，运行不受信任的策略时需另行隔离。

## 作为依赖

源码归档由宿主安装后调用 `import { ensureBuilt } from 'strudel-ear/build'` 并执行 `ensureBuilt()`，构建需要 TypeScript、Vite、React 19.2 和相应类型依赖。使用 `npm pack` 生成的发布包已包含编译产物、Worker 和离线渲染脚本。浏览器组件需要 React、lucide-react 和支持 Vite Worker 的构建环境。

| 入口 | 用途 |
| --- | --- |
| `strudel-ear` | 游戏规则、音色、示范曲、评分、回放序列化 |
| `strudel-ear/check` | 限时、限制堆内存的 Node 模式检查 |
| `strudel-ear/browser-engine` | 浏览器内展开事件与离线合成 |
| `strudel-ear/renderer` | Node 无头 Chromium 渲染，调用者负责关闭 |
| `strudel-ear/author` | 题包制作、自测和解析 |
| `strudel-ear/runner` | 单局、批量、策略和模型接口 |
| `strudel-ear/ui`、`strudel-ear/ui/style.css` | Studio、Workshop、Player、Replay、音色库和评分组件 |

正式曲库由评测宿主管理。宿主提供题目、隔离、调度、额度账本、提交冻结、官方复测与成绩归档。

## 验证

```sh
npm run check
STRUDEL_EAR_TEST_BROWSER=1 npm test
npm run test:web
STRUDEL_EAR_TEST_BROWSER=1 npm run test:install
```

浏览器测试需要 Playwright Chromium 或 `CHROMIUM_BIN`。安装测试会在临时目录离线安装本地 tarball，检查类型、Worker、CLI 和回放。用 `npm run examples` 可重新生成自带的三段示例 WAV。
