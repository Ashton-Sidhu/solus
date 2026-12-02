import { z } from 'zod'

/**
 * The commands of the Atlassian CLI that a tool may run, read from the CLI's
 * own help index (`twg help --all -o jsonl`), and the one rule that admits a
 * call (docs/plans/atlassian-cli-server.md §12.1). The index names each
 * command's access and options, so the rule needs no list written by hand for
 * the commands themselves.
 */

/** One `idx` line of the help index. The CLI adds fields; the ones not named here are ignored. */
const indexLineSchema = z.object({
  type: z.literal('idx'),
  path: z.array(z.string().min(1)).min(1),
  access: z.enum(['read', 'mutation', 'unknown']),
  kind: z.string().default(''),
  desc: z.string().default(''),
  opts: z.array(z.string()).default([]),
  leaf: z.boolean().nullish(),
})

export interface CatalogCommand {
  /** The words after `twg`: `['jira', 'workitem', 'get']`. */
  path: string[]
  access: 'read' | 'mutation'
  /** The CLI's own kind, such as `resource-get` or `resource-delete`. */
  kind: string
  /** The option names the CLI lists for the command, long and short. */
  options: string[]
  description: string
}

/** The tool that asks: `read` never changes data at Atlassian, `write` does. */
export type CommandTool = 'read' | 'write'

export type Admission = { ok: true; command: CatalogCommand } | { ok: false; refusal: string }

/**
 * Namespaces no tool runs, whatever their access: the sign-in and the CLI's
 * own state belong to Solus, `env` prints credentials, and `admin` needs an
 * organization key. `auth profile list` is a read command, so access alone
 * does not keep these out.
 */
const BLOCKED_NAMESPACES = new Set([
  'login', 'logout', 'setup', 'consent', 'auth', 'env', 'upgrade', 'uninstall', 'upkeep', 'skills', 'cache',
  'completion', 'admin', 'doctor', 'integrations', 'capabilities', 'submit-feedback', 'help', 'help-map',
])

/** The global options of the CLI that shape an answer and reach nothing else. */
const GLOBAL_OPTIONS = new Set(['--select', '--agent-fields', '--output-shape', '--api-version', '--show-cost'])

/**
 * Options that name a file on the host, or that act on the host's desktop.
 * Read from the 1.4.8 index by hand; each option that ends in `-file` is
 * refused too.
 */
const HOST_OPTIONS = new Set(['--file', '--file-map', '--out', '--output-path', '--from-clipboard', '--open'])

/** The last word of a command that sends a file of the host to Atlassian. It takes the path as a plain argument, which no option rule sees. */
const HOST_FILE_VERB = 'upload'

const NEAREST_LIMIT = 6

function commandKey(path: readonly string[]): string {
  return path.join(' ')
}

/** `--limit=20` names the option `--limit`. A negative number is a value, not an option. */
function optionNameOf(argument: string): string | null {
  if (!argument.startsWith('-') || /^-\d/.test(argument)) return null
  const equals = argument.indexOf('=')
  return equals === -1 ? argument : argument.slice(0, equals)
}

function namesHostFile(option: string): boolean {
  return HOST_OPTIONS.has(option) || option.endsWith('-file')
}

export class CommandCatalog {
  private readonly commands = new Map<string, CatalogCommand>()

  constructor(commands: readonly CatalogCommand[]) {
    for (const command of commands) this.commands.set(commandKey(command.path), command)
  }

  get size(): number {
    return this.commands.size
  }

  find(path: readonly string[]): CatalogCommand | null {
    return this.commands.get(commandKey(path)) ?? null
  }

  /** The commands closest to a path that is not one: those under its longest known prefix. */
  nearest(path: readonly string[]): CatalogCommand[] {
    for (let length = path.length; length > 0; length -= 1) {
      const prefix = `${commandKey(path.slice(0, length))} `
      const under = [...this.commands.values()].filter((command) => `${commandKey(command.path)} `.startsWith(prefix))
      if (under.length > 0) return under.slice(0, NEAREST_LIMIT)
    }
    return []
  }
}

/**
 * The catalog in the text of `twg help --all -o jsonl`. Only a line with
 * `leaf: true` is a command; a namespace has no `leaf` and its access is
 * `unknown`. A line that is not an index line is skipped, so a new field or a
 * new line type of a later CLI does not break the read.
 */
export function parseCommandCatalog(indexText: string): CommandCatalog {
  const commands: CatalogCommand[] = []
  for (const line of indexText.split('\n')) {
    if (!line.trim()) continue
    let json: unknown
    try {
      json = JSON.parse(line)
    } catch {
      continue
    }
    const parsed = indexLineSchema.safeParse(json)
    if (!parsed.success || parsed.data.leaf !== true || parsed.data.access === 'unknown') continue
    const { path, access, kind, desc, opts } = parsed.data
    commands.push({ path, access, kind, options: opts, description: desc })
  }
  if (commands.length === 0) throw new Error('The Atlassian CLI gave no command index.')
  return new CommandCatalog(commands)
}

function unknownCommandRefusal(catalog: CommandCatalog, path: readonly string[]): string {
  const near = catalog.nearest(path).map((command) => `twg ${commandKey(command.path)}`)
  const hint = near.length > 0 ? ` Commands near it: ${near.join('; ')}.` : ''
  return `"${commandKey(path)}" is not a command of the Atlassian CLI.${hint} Find a command with atlassian_help.`
}

/** The one rule that says whether a tool may run a command with these arguments. */
export function admit(catalog: CommandCatalog, tool: CommandTool, path: readonly string[], args: readonly string[]): Admission {
  const command = catalog.find(path)
  if (!command) return { ok: false, refusal: unknownCommandRefusal(catalog, path) }
  const namespace = command.path[0] ?? ''
  if (BLOCKED_NAMESPACES.has(namespace)) {
    return { ok: false, refusal: `Solus does not run "twg ${namespace}" for an agent. The sign-in and the settings of the Atlassian CLI are in Settings → MCP.` }
  }
  if (command.path.at(-1) === HOST_FILE_VERB) {
    return { ok: false, refusal: `"twg ${commandKey(command.path)}" sends a file of the host. Solus does not run it for an agent.` }
  }
  if (tool === 'read' && command.access !== 'read') {
    return { ok: false, refusal: `"twg ${commandKey(command.path)}" changes data. Use atlassian_write.` }
  }
  if (tool === 'write' && command.access !== 'mutation') {
    return { ok: false, refusal: `"twg ${commandKey(command.path)}" only reads. Use atlassian_read.` }
  }
  for (const argument of args) {
    if (argument === '--') return { ok: false, refusal: 'The argument "--" is not accepted.' }
    const option = optionNameOf(argument)
    if (option === null) continue
    if (namesHostFile(option)) {
      return { ok: false, refusal: `The option ${option} names a file on the host. Solus does not pass it for an agent; give the value inline.` }
    }
    if (!command.options.includes(option) && !GLOBAL_OPTIONS.has(option)) {
      const listed = command.options.filter((name) => !namesHostFile(name))
      const known = listed.length > 0 ? ` Its options: ${listed.join(' ')}.` : ' It has no options.'
      return { ok: false, refusal: `"twg ${commandKey(command.path)}" has no option ${option}.${known}` }
    }
  }
  return { ok: true, command }
}
