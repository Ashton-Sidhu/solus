import { matchCheck } from './turn-verification'
import { shortCheck } from './turn-steps'

const SETUP_STEP = /^(?:builtin\s+cd|cd|export|set|source|\.|sleep|unset|alias|true|:)(?:\s|$)/
const ASSIGNMENT = /^[A-Za-z_]\w*=(?:"[^"]*"|'[^']*'|\$\([^)]*\)|[^\s"']*)/
const PREFIX = /^(?:time|env|command|exec|nohup|sudo|then|do|if|!|\(|\{)\s*/
const COMMANDS_WITH_VERBS = new Set([
  'bun', 'npm', 'pnpm', 'yarn', 'npx', 'bunx', 'uv', 'git', 'gh', 'cargo', 'go', 'docker', 'kubectl',
  'xcrun', 'wrangler', 'brew', 'pip', 'swift', 'make', 'deno', 'terraform', 'fly', 'solus',
])
const COMMANDS_WITH_SCRIPTS = new Set(['bun run', 'npm run', 'pnpm run', 'yarn run', 'uv run', 'docker compose', 'gh pr', 'gh run', 'xcrun simctl'])
const PLAIN_WORD = /^[A-Za-z][\w:-]*$/

function withoutPrefixes(step: string): string {
  let text = step.trim()
  for (;;) {
    const assignment = ASSIGNMENT.exec(text)?.[0]
    const next = (assignment ? text.slice(assignment.length) : text.replace(PREFIX, '')).trim()
    if (next === text) return text
    text = next
  }
}

export function mainCommand(command: string): string {
  const body = command.split(/<<-?\s*['"]?\w+/)[0]
  for (const part of body.split(/\n|;|&&|\|\|/)) {
    if (part.trimStart().startsWith('#')) continue
    const step = withoutPrefixes(part)
    if (step && !SETUP_STEP.test(step)) return step
  }
  return command.trim().split('\n')[0] ?? ''
}

export function commandName(command: string): string {
  const check = matchCheck(command)
  if (check) return shortCheck(check.command)
  const [first = '', ...rest] = mainCommand(command).split(/\s+/)
  const program = first.replace(/^["']|["']$/g, '').split('/').at(-1) || first
  if (!COMMANDS_WITH_VERBS.has(program)) return program
  const words = [program]
  for (const word of rest) {
    if (!PLAIN_WORD.test(word)) break
    words.push(word)
    if (words.length === 2 && COMMANDS_WITH_SCRIPTS.has(words.join(' '))) continue
    break
  }
  return words.join(' ')
}
