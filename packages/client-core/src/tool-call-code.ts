import { z } from 'zod'

export interface ToolCallCode {
  language: 'bash' | 'json'
  code: string
}

const COMMAND_TOOLS = new Set(['Bash', 'exec_command', 'shell', 'local_shell', 'command_execution'])

const DESCRIBED_TOOLS = new Set(['Read', 'NotebookRead', 'Edit', 'NotebookEdit', 'Write', 'Agent', 'Task'])

const commandSchema = z.union([z.string(), z.array(z.string())])
const commandInputSchema = z.object({ command: commandSchema.optional(), cmd: commandSchema.optional() })
const jsonSchema = z.json()
const structuredInputSchema = z.union([z.looseObject({}), z.array(jsonSchema)])
type JsonValue = z.infer<typeof jsonSchema>

export function toolCallCode(toolName: string, input: string | null | undefined): ToolCallCode | null {
  const source = input?.trim()
  if (!source || DESCRIBED_TOOLS.has(toolName)) return null
  const value = parseJson(source)
  if (COMMAND_TOOLS.has(toolName)) {
    const command = value === undefined ? source : commandOf(value)
    return command ? { language: 'bash', code: formatShellCommand(unwrapShell(command)) } : null
  }
  const structured = structuredInputSchema.safeParse(value)
  if (!structured.success) return null
  const code = JSON.stringify(structured.data, null, 2)
  return code === '{}' || code === '[]' ? null : { language: 'json', code }
}

function parseJson(source: string): JsonValue | undefined {
  if (source[0] !== '{' && source[0] !== '[') return undefined
  try {
    return jsonSchema.parse(JSON.parse(source))
  } catch {
    return undefined
  }
}

function commandOf(value: JsonValue): string | null {
  const parsed = commandInputSchema.safeParse(value)
  const command = parsed.success ? parsed.data.command ?? parsed.data.cmd : undefined
  if (!Array.isArray(command)) return command?.trim() || null
  const [program, flag, script] = command
  if (command.length === 3 && program.endsWith('sh') && flag.startsWith('-')) return script.trim() || null
  return command.join(' ').trim() || null
}

function unwrapShell(command: string): string {
  const match = /^(?:\S*\/)?(?:ba|z)?sh\s+-l?c\s+(['"])([\s\S]*)\1$/.exec(command)
  if (!match) return command
  const [, quote, body] = match
  if (quote === "'") {
    const escapes = [`'\\''`, `'"'"'`]
    if (escapes.reduce((rest, escape) => rest.replaceAll(escape, ''), body).includes("'")) return command
    return escapes.reduce((script, escape) => script.replaceAll(escape, "'"), body)
  }
  if (/(^|[^\\])(\\\\)*"/.test(body)) return command
  return body.replace(/\\([\\$"`])/g, '$1')
}

export function formatShellCommand(command: string): string {
  const source = command.trim()
  if (source.includes('\n') || /(^|\s)case\s/.test(source)) return source
  const breaks = statementBreaks(source)
  if (!breaks) return source
  const statements: string[][] = [[]]
  let start = 0
  for (const { at, operator } of breaks) {
    const text = source.slice(start, at).trim()
    statements[statements.length - 1].push(operator === ';' ? text : `${text} ${operator}`)
    if (operator === ';') statements.push([])
    start = at + operator.length
  }
  statements[statements.length - 1].push(source.slice(start).trim())
  return indentedStatements(statements)
}

const CHAIN_LINE_LIMIT = 60
const BLOCK_HEADS = /^(?:for|while|until|select|if|elif)\b/
const BLOCK_OPENER = /^(do|then)(?:\s+|$)/
const BLOCK_MIDDLE = /^(?:elif|else)(?:\s|$)/
const BLOCK_END = /^(?:done|fi)(?![\w-])/

function indentedStatements(statements: string[][]): string {
  const lines: string[] = []
  let depth = 0
  const write = (text: string) => lines.push('  '.repeat(depth) + text)
  for (const parts of statements) {
    let [head, ...chained] = parts
    const opener = BLOCK_OPENER.exec(head)
    if (opener && lines.length) {
      lines[lines.length - 1] += `; ${opener[1]}`
      depth++
      head = head.slice(opener[0].length)
    } else if (BLOCK_END.test(head) || BLOCK_MIDDLE.test(head)) {
      depth = Math.max(0, depth - 1)
      if (/^else\s/.test(head)) {
        write('else')
        head = head.slice('else'.length).trim()
        depth++
      } else if (head === 'else') {
        write(head)
        depth++
        continue
      }
    }
    const chain = [head, ...chained].filter(Boolean)
    if (!chain.length) continue
    const joined = chain.join(' ')
    if (BLOCK_HEADS.test(head) || joined.length <= CHAIN_LINE_LIMIT) write(joined)
    else chain.forEach(write)
  }
  return lines.join('\n')
}

const DEPTH_STEPS = new Map([['[[', 1], [']]', -1], ['(', 1], [')', -1], ['{', 1], ['}', -1]])

function statementBreaks(source: string): Array<{ at: number; operator: string }> | null {
  const breaks: Array<{ at: number; operator: string }> = []
  let depth = 0
  for (let i = 0; i < source.length; i++) {
    const char = source[i]
    const pair = source.slice(i, i + 2)
    const group = groupToken(source, i)
    if (char === '\\') {
      i++
    } else if (char === "'" || char === '"' || char === '`') {
      i = quotedEnd(source, i)
      if (i < 0) return null
    } else if (char === '#' && /^\s?$/.test(source[i - 1] ?? '')) {
      break
    } else if (group) {
      depth += DEPTH_STEPS.get(group) ?? 0
      if (depth < 0) return null
      i += group.length - 1
    } else if (depth === 0 && (pair === '&&' || pair === '||' || char === ';')) {
      const operator = char === ';' ? ';' : pair
      breaks.push({ at: i, operator })
      i += operator.length - 1
    }
  }
  return depth === 0 ? breaks : null
}

function groupToken(source: string, i: number): string | null {
  const pair = source.slice(i, i + 2)
  if (DEPTH_STEPS.has(pair)) return pair
  return DEPTH_STEPS.has(source[i]) ? source[i] : null
}

function quotedEnd(source: string, start: number): number {
  const quote = source[start]
  for (let i = start + 1; i < source.length; i++) {
    if (source[i] === '\\' && quote !== "'") i++
    else if (source[i] === quote) return i
  }
  return -1
}
