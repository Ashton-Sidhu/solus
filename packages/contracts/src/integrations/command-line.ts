import type { IntegrationLaunch } from '../integration-types'

export type CommandLineSplit =
  | { ok: true; launch: Pick<IntegrationLaunch, 'command' | 'args'> }
  | { ok: false; reason: string }

const SHELL_OPERATORS = new Map([
  ['|', 'a pipe (|)'],
  ['&', 'an ampersand (&)'],
  [';', 'a semicolon (;)'],
  ['<', 'a redirect (<)'],
  ['>', 'a redirect (>)'],
  ['`', 'a backquote (`)'],
])

function refused(what: string): CommandLineSplit {
  return { ok: false, reason: `The command has ${what}. Solus starts the program without a shell, so write one program and its arguments only.` }
}

function expansionAt(line: string, index: number): string | null {
  return line[index] === '$' && /[A-Za-z_{(]/.test(line[index + 1] ?? '') ? `a $ expansion (${line.slice(index, index + 2)}…)` : null
}

function quoted(line: string, start: number): { text: string; end: number } | { refusal: CommandLineSplit } {
  const quote = line[start]
  let text = ''
  for (let index = start + 1; index < line.length; index++) {
    const char = line[index]
    if (char === quote) return { text, end: index }
    if (quote === '"') {
      const expansion = expansionAt(line, index)
      if (expansion) return { refusal: refused(expansion) }
      if (char === '`') return { refusal: refused('a backquote (`)') }
      if (char === '\\' && /["\\$`]/.test(line[index + 1] ?? '')) {
        text += line[++index]
        continue
      }
    }
    text += char
  }
  return { refusal: { ok: false, reason: `The command has a ${quote === '"' ? 'double' : 'single'} quote that is not closed.` } }
}

export function splitCommandLine(line: string): CommandLineSplit {
  const words: string[] = []
  let word: string | null = null
  for (let index = 0; index < line.length; index++) {
    const char = line[index]
    const operator = SHELL_OPERATORS.get(char) ?? expansionAt(line, index)
    if (operator) return refused(operator)
    if (/\s/.test(char)) {
      if (word !== null) words.push(word)
      word = null
      continue
    }
    word ??= ''
    if (char === "'" || char === '"') {
      const part = quoted(line, index)
      if ('refusal' in part) return part.refusal
      word += part.text
      index = part.end
    } else if (char === '\\') {
      if (index + 1 < line.length) word += line[++index]
    } else word += char
  }
  if (word !== null) words.push(word)
  const [command, ...args] = words
  if (!command) return { ok: false, reason: 'Type a command, such as npx -y @modelcontextprotocol/server-everything.' }
  return { ok: true, launch: { command, args } }
}
