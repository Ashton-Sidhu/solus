import { DEFAULT_IDLE_STOP_MINUTES, integrationEnvNameSchema, type Integration, type IntegrationFacts, type IntegrationIdleStop, type IntegrationLaunch, type IntegrationStopReason } from '../integration-types'
import { splitCommandLine } from './command-line'
import { loopbackServerPort } from './local-servers'


export const COMMAND_ADMIN_ONLY = 'Only an administrator of this host can add or change a command.'

export function commandHostNote(hostName: string): string {
  return `Runs on ${hostName} as the user that runs Solus, and can change files there. It stays on ${hostName} and is not in your agent profile.`
}

function quoteWord(word: string): string {
  if (/^[A-Za-z0-9_@%+=:,./~-]+$/.test(word)) return word
  return `'${word.replace(/'/g, `'\\''`)}'`
}

export function commandLineText(launch: Pick<IntegrationLaunch, 'command' | 'args'>): string {
  return [launch.command, ...launch.args].map(quoteWord).join(' ')
}

export function suggestedCommandName(launch: Pick<IntegrationLaunch, 'command' | 'args'>): string {
  const runners = new Set(['npx', 'bunx', 'pnpx', 'uvx', 'pipx', 'docker', 'node', 'python', 'python3', 'deno', 'bun', 'uv'])
  const program = launch.command.split(/[\\/]/).pop() ?? launch.command
  const word = runners.has(program) ? launch.args.find((arg) => !arg.startsWith('-') && !['run', 'x', 'exec'].includes(arg)) : undefined
  const base = (word ?? program).replace(/@[^/@]*$/, '').split('/').pop() || program
  return base.slice(0, 200)
}

export type EnvNamesCheck = { ok: true; names: string[] } | { ok: false; reason: string }

export function parseEnvNames(text: string): EnvNamesCheck {
  const names = text.split(/[\s,]+/).filter((name) => name.length > 0)
  for (const name of names) {
    if (!integrationEnvNameSchema.safeParse(name).success) return { ok: false, reason: `${name} is not a variable name. Use letters, digits, and underscores, and do not start with a digit.` }
  }
  const twice = names.find((name, index) => names.indexOf(name) !== index)
  if (twice) return { ok: false, reason: `${twice} is named twice.` }
  if (names.length > 64) return { ok: false, reason: 'Name at most 64 environment variables.' }
  return { ok: true, names }
}

export interface CommandDraft {
  name?: string
  line: string
  cwd: string
  envNames: string
}

export type CommandDraftField = 'line' | 'cwd' | 'envNames'

export type CommandDraftCheck =
  | { ok: true; name: string; launch: IntegrationLaunch; envNames: string[] }
  | { ok: false; field: CommandDraftField; reason: string }

export function checkCommandDraft(draft: CommandDraft): CommandDraftCheck {
  const split = splitCommandLine(draft.line)
  if (!split.ok) return { ok: false, field: 'line', reason: split.reason }
  const cwd = draft.cwd.trim()
  if (cwd.length > 4096) return { ok: false, field: 'cwd', reason: 'The folder path is too long.' }
  const names = parseEnvNames(draft.envNames)
  if (!names.ok) return { ok: false, field: 'envNames', reason: names.reason }
  const launch: IntegrationLaunch = cwd ? { ...split.launch, cwd } : split.launch
  return { ok: true, name: draft.name?.trim() || suggestedCommandName(launch), launch, envNames: names.names }
}

export function commandDraftOf(launch: IntegrationLaunch, envNames: readonly string[]): CommandDraft {
  return { line: commandLineText(launch), cwd: launch.cwd ?? '', envNames: envNames.join(', ') }
}

export type CommandProcessActionKind = 'start' | 'start-again' | 'test-again' | 'stop' | 'cancel'

export interface CommandProcessAction {
  kind: CommandProcessActionKind
  label: string
  isEnabled: boolean
}

export type CommandProcessState = 'checking' | 'not-started' | 'starting' | 'running' | 'stopped' | 'ended' | 'failed' | 'not-installed' | 'cannot-run'

export interface CommandProcessStatus {
  state: CommandProcessState
  label: string
  tone: 'ready' | 'muted' | 'attention' | 'error'
  detail: string | null
  stderrTail: string | null
  actions: CommandProcessAction[]
  blockedReason: string | null
}

export interface CommandProcessInput {
  facts: Pick<IntegrationFacts, 'era' | 'process'> | undefined
  isStarting: boolean
  mayRunCommands: boolean
  needsValues: boolean
  idleStop: IntegrationIdleStop | undefined
}

export const IDLE_STOP_CHOICES: readonly IntegrationIdleStop[] = [5, 10, 30, 60, 'never']

function minutesText(minutes: number): string {
  if (minutes % 60 === 0) return minutes === 60 ? '1 hour' : `${minutes / 60} hours`
  return minutes === 1 ? '1 minute' : `${minutes} minutes`
}

export function idleStopChoiceText(idleStop: IntegrationIdleStop): string {
  return idleStop === 'never' ? 'Never' : `After ${minutesText(idleStop)}`
}

function idleStopSentence(idleStop: IntegrationIdleStop | undefined): string {
  const time = idleStop ?? DEFAULT_IDLE_STOP_MINUTES
  return time === 'never' ? 'It keeps running until you press Stop.' : `It stops after ${minutesText(time)} without use.`
}

const STOP_REASON_TEXT = {
  idle: 'It stopped because nothing used it.',
  stop: 'It stopped when Stop was pressed.',
  limit: 'It stopped to make room for another command: at most 16 run on this host at one time.',
} satisfies { [reason in IntegrationStopReason]: string }

const ACTION_LABELS = {
  start: 'Start and test',
  'start-again': 'Start again',
  'test-again': 'Test again',
  stop: 'Stop',
  cancel: 'Cancel',
} satisfies { [kind in CommandProcessActionKind]: string }

export function commandProcessStatus(input: CommandProcessInput): CommandProcessStatus {
  const blockedReason = !input.mayRunCommands ? COMMAND_ADMIN_ONLY : input.needsValues ? 'Enter the environment values first.' : null
  const actions = (...kinds: CommandProcessActionKind[]): CommandProcessAction[] =>
    kinds.map((kind) => ({ kind, label: ACTION_LABELS[kind], isEnabled: kind === 'stop' || kind === 'cancel' || blockedReason === null }))
  const status = (state: CommandProcessState, label: string, tone: CommandProcessStatus['tone'], detail: string | null, list: CommandProcessAction[], stderrTail: string | null = null): CommandProcessStatus =>
    ({ state, label, tone, detail, stderrTail, actions: list, blockedReason: list.some((action) => !action.isEnabled) ? blockedReason : null })

  if (input.isStarting) return status('starting', 'Starting…', 'muted', 'Solus starts the command and lists its tools.', actions('cancel'))
  const process = input.facts?.process
  if (!process) return status('checking', 'Checking…', 'muted', null, [])
  const stderrTail = process.stderrTail?.trim() ? process.stderrTail : null
  const idleLabel = blockedReason === null ? 'Ready' : 'Stopped'
  const idleTone: CommandProcessStatus['tone'] = blockedReason === null ? 'ready' : 'muted'
  switch (process.state) {
    case 'running':
      return status('running', 'Running', 'ready', idleStopSentence(input.idleStop), actions('stop', 'test-again'))
    case 'stopped':
      if (process.message) return status('ended', 'Stopped by itself', 'attention', `${process.message} The next use starts it again.`, actions('start-again', 'test-again'), stderrTail)
      if (process.stopReason === 'stop') return status('stopped', 'Stopped', 'muted', `${STOP_REASON_TEXT.stop} The next use starts it again.`, actions('start', 'test-again'))
      if (process.stopReason) return status('stopped', idleLabel, idleTone, `${STOP_REASON_TEXT[process.stopReason]} The next use starts it again.`, actions('start', 'test-again'))
      if (input.facts?.era) return status('stopped', idleLabel, idleTone, `${idleStopSentence(input.idleStop)} The next use starts it again.`, actions('start', 'test-again'))
      return status('not-started', blockedReason === null ? 'Ready' : 'Not started', idleTone, 'It starts when an agent first uses it. Start and test it now to see its tools.', actions('start'))
    case 'failed':
      if (process.startFailure === 'not-installed') return status('not-installed', 'Not installed', 'error', process.message ?? null, actions('start-again'), stderrTail)
      if (process.startFailure === 'not-runnable') return status('cannot-run', 'Cannot run', 'error', process.message ?? null, actions('start-again'), stderrTail)
      return status('failed', 'Failed', 'error', process.message ?? null, actions('start-again'), stderrTail)
  }
}

export function showsFactsOnRow(integration: Integration | undefined): boolean {
  return integration?.kind === 'stdio' || (integration?.kind === 'mcp' && loopbackServerPort(integration.url) !== null)
}
