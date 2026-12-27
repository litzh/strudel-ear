import { parse } from 'acorn'

// Preserve tempo declarations and trailing comments. A selected range is
// replaced verbatim, while + on a complete pattern adds a playable voice.
export function insertVoice(code: string, snippet: string, start: number, end: number) {
  const replace = (from: number, to: number, value: string, caret = value.length) => ({
    code: code.slice(0, from) + value + code.slice(to),
    caret: from + caret,
  })
  if (start === end) {
    try {
      const last = parse(code, { ecmaVersion: 2024 }).body.at(-1)
      if (last?.type === 'ExpressionStatement') {
        const pattern = last.expression
        if (pattern.type === 'CallExpression' && pattern.callee.type === 'Identifier') {
          if (pattern.callee.name === 'stack' && pattern.arguments.length) {
            const from = pattern.arguments[0].start
            return replace(from, from, snippet + ',\n  ', snippet.length)
          }
          if (['setcpm', 'setcps'].includes(pattern.callee.name))
            return replace(code.length, code.length, '\n' + snippet)
        }
        const first = 'stack(\n  ' + snippet
        const stacked = first + ',\n  ' + code.slice(pattern.start, pattern.end) + '\n)'
        return replace(pattern.start, pattern.end, stacked, first.length)
      }
    } catch {
      // While a pattern is incomplete, insert at the caret like a text editor.
    }
  }
  return replace(start, end, snippet)
}
