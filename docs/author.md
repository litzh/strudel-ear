# 出题工坊

## 从一段音乐到一首题

1. 从「自由创作」选择「制作挑战题」带入当前代码、速度与循环数，也可以直接打开「出题工坊」。
2. 填写曲目 ID、曲名、描述与考察重点。公开题面中的文字都会出现在挑战包里，请勿填写参考答案或作者私密信息。
3. 设定难度、速度和预算。每个循环 4 拍。若代码含 `setcpm` 或 `setcps`，可以点「采用代码速度」同步题面。
4. 点击「生成目标并自测」。第一次渲染生成目标 WAV，第二次独立渲染参考代码并计算四维评分。试听目标，检查削波、音量、事件数和可复现性。即使波形一致，变化很少的频段也可能使相应维度低于满分。
5. 点击「盲玩」按挑战规则试听与提交。编辑中的题面和参考代码临时保存在当前标签页的会话存储中，返回后需重新生成音频。关闭标签页前请导出作者包。

「导入题包」可以打开两种文件。挑战包会直接进入限次挑战，作者包可以继续编辑，重新自测时会从代码生成新的目标。修改题目后需再次自测才能导出。

| 文件 | 用途 | 内容 |
| --- | --- | --- |
| `*.author.json` | 作者留存和编辑 | 公开题面、目标 WAV、参考代码 |
| `*.challenge.json` | 供玩家或 AI 挑战 | 公开题面、目标 WAV |

外部音频通过「用 WAV 练习」打开。请先设置想用的 BPM，再选择单声道或双声道 PCM WAV，长度 0.25～60 秒，最大 32 MiB。浏览器将它转换成 22,050 Hz 双声道目标音频。自选音频可能无法用内置音色准确复现，只开放练习。练习标记会随回放保存。

## 题包约定

每个 JSON 文件只包含一首曲目，上限 8 MiB。顶层有 `kind`（`challenge` 或 `author`）、`version`（1）、`protocol`（`strudel-ear-2`）及 `track`。仅作者包另有顶层 `referenceCode`。公开字段使用白名单，导入拒绝未知字段和外部引用。

| track 字段 | 限制 |
| --- | --- |
| `id`、`title` | ID 为 1～64 位字母、数字、下划线或连字符，首位为字母或数字。曲名最长 100 字符 |
| `description`、`focus` | 最长 1000、300 字符，可留空 |
| `level`、`renderLimit` | 难度 1～5，每局 1～100 次成功试听渲染 |
| `maxChars`、`maxLines` | 1～16384 个有效字符，1～1024 行 |
| `bpm`、`cps`、`durationSec` | 24～960 BPM，CPS 等于 BPM 除以 240，1～16 个完整循环且不超过 60 秒。兼容按最近 0.01 秒取整的题面 |
| `wavBase64` | WAV 的 Base64，规范的 44 字节文件头，22,050 Hz、16 位 PCM、双声道，帧数为 `Math.ceil(durationSec * 22050)` |

题包格式校验检查音频规格、静音、时长、预算和参考代码语法。它不证明题包来源，也不证明外部作者包里的音频由所附代码生成。指定正式题目之前请重新运行自测、确认音频，并由宿主管理发布与内容指纹。

## API 示例

在本项目执行 `npm run build`，确保可用 Chromium。下例在 Node.js 中构造一道题并生成两个题包。

```js
import { writeFile } from 'node:fs/promises'
import { createTrack, selfTest, exportAuthor, exportChallenge } from 'strudel-ear/author'
import { createStrudelRenderer } from 'strudel-ear/renderer'

const spec = createTrack({
  id: 'dusk', title: '暮色', level: 1, description: '听写四拍鼓组', focus: '节奏',
  bpm: 120, cycles: 4, maxChars: 200, maxLines: 8, renderLimit: 6,
  referenceCode: 's("bd ~ bd ~, ~ sd ~ sd, hh*8").gain(0.45)',
})
const renderer = await createStrudelRenderer()
try {
  const report = await selfTest(spec, renderer.render)
  console.log(report.score, report.repeatable, report.stats)
  await writeFile('dusk.author.json', exportAuthor(report.track))
  await writeFile('dusk.challenge.json', exportChallenge(report.track))
} finally {
  await renderer.close()
}
```

`parseAuthor(text)` 与 `parseChallenge(text)` 返回音频已解码为 `Uint8Array` 的曲目。`validateChallenge(track)` 校验内存中的曲目并挑选公开字段。宿主若以 URL 保存音频，调用前请自行加载为 WAV 字节。浏览器可直接将 `renderStrudelOffline` 传给 `selfTest`。
