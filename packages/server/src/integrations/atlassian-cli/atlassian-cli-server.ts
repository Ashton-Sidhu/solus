import { z } from 'zod'
import { Server, type CallToolRequest, type CallToolResult } from '@modelcontextprotocol/server'
import { listedTool, resultText } from '../solus-servers/solus-server'
import { admit, type CommandCatalog, type CommandTool } from './command-catalog'
import type { CliAnswer, CliFailureReason, CliJson } from './cli-run'

/**
 * The Atlassian CLI server (docs/plans/atlassian-cli-server.md §12.5): three
 * tools over the CLI's commands. The agent finds a command with the CLI's own
 * help, then runs it through the read tool or the write tool. The tools see
 * the CLI only through `AtlassianCliCalls`, so they hold no credential and
 * start no process themselves.
 */

/** What the tools need from the host for one person's connection. */
export interface AtlassianCliCalls {
  /** The commands of the installed CLI, with the person's Rovo commands choice applied. */
  catalog(): Promise<CommandCatalog>
  /** Runs `twg <path> <args>` with JSON output, for `site` or the connection's own site. */
  run(path: readonly string[], args: readonly string[], site: string | null, signal: AbortSignal): Promise<CliAnswer>
  /** The host names of the person's sites, such as `acme.atlassian.net`. */
  sites(): Promise<string[]>
}

/**
 * The calls of a person who has no connection: the gateway lists the tools of
 * a server before anybody connected, and that needs no CLI.
 */
export const DISCONNECTED_CLI_CALLS: AtlassianCliCalls = {
  catalog: () => Promise.reject(new Error('Atlassian is not set up. The person sets it up in Settings → MCP.')),
  run: () => Promise.resolve({ kind: 'failed', reason: 'not-started' }),
  sites: () => Promise.resolve([]),
}

export interface AtlassianCliServerDeps {
  /** The CLI refused the sign-in: the connection needs a new one. */
  onRefused(message: string): void
}

type ToolArguments = CallToolRequest['params']['arguments']

export const ATLASSIAN_CLI_INSTRUCTIONS = [
  'Atlassian through the Atlassian CLI: Jira, Confluence, Jira Service Management, Bitbucket, Assets, goals, projects, people, and teams.',
  'Method: find a command with atlassian_help, then run it with atlassian_read (reads) or atlassian_write (changes; the person approves each one).',
  'Give a command as a list of words without "twg", and its arguments as a second list: command ["jira", "workitem", "get"], args ["PROJ-1"].',
  'Add no output option: the answer is always JSON. To get less, add "--select" with the data paths you need.',
  'Common commands that need no help call:',
  '- Get Jira work items: command ["jira", "workitem", "get"], args ["PROJ-1", "PROJ-2"].',
  '- Find Jira work items by text: command ["jira", "workitem", "search"], args ["login failures", "--limit", "20"].',
  '- Find Jira work items by JQL: command ["jira", "workitem", "query"], args ["--jql", "assignee = currentUser() AND statusCategory != Done"].',
  '- Read a Confluence page: command ["confluence", "content", "get"], args ["12345"] (an id or a URL).',
  '- Find Confluence pages by text: command ["confluence", "search", "text"], args ["launch plan", "--limit", "10"].',
  'For any other command, call atlassian_help with "describe" first: it gives the arguments, each option, what is required, and an example.',
].join('\n')

const commandInput = z.object({
  command: z.array(z.string().min(1)).min(1).max(8).describe('The command as a list of words without "twg": ["jira", "workitem", "get"].'),
  args: z.array(z.string()).max(64).optional().describe('The arguments and options, one list item each: ["PROJ-1", "--fields", "summary,status"]. Add no output option.'),
  site: z.string().min(1).optional().describe('One of the person\'s Atlassian sites, such as acme.atlassian.net, when the call is not for their default site.'),
})

const helpInput = z.object({
  search: z.string().min(1).optional().describe('Words that say what you want to do, such as "jira sprint issues". Gives the best commands, one line each.'),
  describe: z.array(z.string().min(1)).min(1).max(5).optional().describe('Commands to describe in full, each as one string: ["jira workitem search"]. Gives arguments, options, required input, rules, and an example.'),
  namespace: z.string().min(1).optional().describe('With "search": only commands under this namespace, such as "confluence".'),
})

interface ToolListing {
  name: string
  title: string
  description: string
  inputSchema: z.ZodObject
  readOnly: boolean
  destructive: boolean
}

const TOOLS = {
  help: {
    name: 'atlassian_help',
    title: 'Find Atlassian commands',
    description: 'Finds commands of the Atlassian CLI ("search") or describes commands in full ("describe"). Use it before atlassian_read or atlassian_write for a command you do not know.',
    inputSchema: helpInput,
    readOnly: true,
    destructive: false,
  },
  read: {
    name: 'atlassian_read',
    title: 'Read from Atlassian',
    description: 'Runs one command of the Atlassian CLI that only reads: get, search, query, and list commands of Jira, Confluence, and the other Atlassian products.',
    inputSchema: commandInput,
    readOnly: true,
    destructive: false,
  },
  write: {
    name: 'atlassian_write',
    title: 'Change data at Atlassian',
    description: 'Runs one command of the Atlassian CLI that changes data: create, update, transition, comment, link, and delete commands. The person approves each call.',
    inputSchema: commandInput,
    readOnly: false,
    // One tool runs the delete commands too, and a hint is for a tool, not for a call.
    destructive: true,
  },
} satisfies Record<'help' | CommandTool, ToolListing>

/** The CLI's error codes that mean the sign-in is gone or was refused. */
const SIGN_IN_ERRORS = new Set(['AUTH_REQUIRED', 'AUTH_INVALID', 'REAUTH_REQUIRED', 'AUTH_ENVELOPE_INVALID', 'AUTH_VAULT_BACKEND_MISMATCH'])
const SIGN_IN_MESSAGE = 'The Atlassian sign-in is not valid any more. The person must sign in again in Settings → MCP.'

const FAILURE_TEXT = {
  timeout: 'The Atlassian CLI did not answer in time. Ask for less, or try again.',
  stopped: 'The call was stopped.',
  'output-limit': 'The answer was larger than Solus reads in one call. Ask for fewer results, or for fewer fields with --select.',
  'not-started': 'The Atlassian CLI is not installed on this host. The person sets it up in Settings → MCP.',
  'not-json': 'The Atlassian CLI gave an answer that Solus could not read.',
} satisfies Record<CliFailureReason, string>

class Refusal extends Error {}

/** `acme.atlassian.net` for a site given as a host name, a URL, or its first label. */
function siteName(value: string): string {
  return value.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '')
}

/** The person's site that `value` names, or a refusal that lists their sites. */
async function chosenSite(calls: AtlassianCliCalls, value: string): Promise<string> {
  const wanted = siteName(value)
  const sites = (await calls.sites()).map(siteName)
  const site = sites.find((candidate) => candidate === wanted || candidate.split('.')[0] === wanted)
  if (!site) throw new Refusal(`"${value}" is not one of the person's Atlassian sites. Their sites: ${sites.join(', ') || 'none'}.`)
  return site
}

/** A call's arguments with the site option taken out. */
interface SiteAndArguments {
  args: string[]
  site: string | null
}

/**
 * The arguments without a site option, and the site it named. The CLI's own
 * examples use `--site`, so a call copied from its help works as written; the
 * site is still checked against the person's sites before the CLI gets it.
 */
function withoutSiteOption(args: readonly string[]): SiteAndArguments {
  const rest: string[] = []
  let site: string | null = null
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index] ?? ''
    if (argument === '--site' || argument === '-s') {
      const value = args[index + 1]
      if (value === undefined) throw new Refusal(`The option ${argument} needs a site.`)
      site = value
      index += 1
    } else if (argument.startsWith('--site=')) {
      site = argument.slice('--site='.length)
    } else {
      rest.push(argument)
    }
  }
  return { args: rest, site }
}

/** A help answer of the CLI: an object, which can have a note for agents. */
const helpAnswerSchema = z.record(z.string(), z.json())

/** The CLI's help tells an agent to set an environment variable. Here the host owns the environment, so the note is removed. */
function withoutAgentGuidance(json: CliJson): CliJson {
  const answer = helpAnswerSchema.safeParse(json)
  if (!answer.success) return json
  const { agent_guidance: _removed, ...rest } = answer.data
  return rest
}

function errorResult(text: string): CallToolResult {
  return { isError: true, content: [{ type: 'text', text }] }
}

function resultOf(answer: CliAnswer, deps: AtlassianCliServerDeps, forAgent: (json: CliJson) => CliJson = (json) => json): CallToolResult {
  switch (answer.kind) {
    case 'data': return { content: [{ type: 'text', text: resultText(forAgent(answer.json)) }] }
    case 'usage-error': return errorResult(answer.text)
    case 'failed': return errorResult(FAILURE_TEXT[answer.reason])
    case 'cli-error':
      if (SIGN_IN_ERRORS.has(answer.code)) {
        deps.onRefused(answer.message)
        return errorResult(SIGN_IN_MESSAGE)
      }
      return errorResult(`${answer.code}: ${answer.message}`)
  }
}

function parsed<Schema extends z.ZodObject>(schema: Schema, raw: ToolArguments): z.output<Schema> {
  const result = schema.safeParse(raw ?? {})
  if (!result.success) throw new Refusal(`Invalid input: ${z.prettifyError(result.error)}`)
  return result.data
}

async function help(calls: AtlassianCliCalls, deps: AtlassianCliServerDeps, raw: ToolArguments, signal: AbortSignal): Promise<CallToolResult> {
  const input = parsed(helpInput, raw)
  if (input.describe) {
    // A `skill:` target is a document of the CLI's own agent skills, which the basic command surface does not have.
    const targets = input.describe.filter((target) => !target.startsWith('skill:') && !target.startsWith('-'))
    if (targets.length === 0) throw new Refusal('Give "describe" one or more commands, each as one string: ["jira workitem get"].')
    return resultOf(await calls.run(['help', 'describe'], targets, null, signal), deps, withoutAgentGuidance)
  }
  if (!input.search) throw new Refusal('Give "search" words, or "describe" a list of commands.')
  // Words only: an option in the search text would be an option of the help command.
  const terms = input.search.split(/\s+/).filter((term) => term && !term.startsWith('-'))
  if (terms.length === 0) throw new Refusal('Give "search" one or more words.')
  const namespace = input.namespace && !input.namespace.startsWith('-') ? ['--namespace', input.namespace] : []
  return resultOf(await calls.run(['help'], [...terms, '--brief', '--limit', '10', ...namespace], null, signal), deps, withoutAgentGuidance)
}

async function runCommand(tool: CommandTool, calls: AtlassianCliCalls, deps: AtlassianCliServerDeps, raw: ToolArguments, signal: AbortSignal): Promise<CallToolResult> {
  const input = parsed(commandInput, raw)
  const given = withoutSiteOption(input.args ?? [])
  const admission = admit(await calls.catalog(), tool, input.command, given.args)
  if (!admission.ok) throw new Refusal(admission.refusal)
  const named = input.site ?? given.site
  const site = named ? await chosenSite(calls, named) : null
  return resultOf(await calls.run(admission.command.path, given.args, site, signal), deps)
}

/** The MCP server one person's session talks to. */
export function atlassianCliMcpServer(calls: AtlassianCliCalls, deps: AtlassianCliServerDeps): Server {
  const server = new Server(
    { name: 'solus-atlassian-cli', version: '1.0.0' },
    { capabilities: { tools: {} }, instructions: ATLASSIAN_CLI_INSTRUCTIONS },
  )
  server.setRequestHandler('tools/list', () => ({ tools: Object.values(TOOLS).map(listedTool) }))
  server.setRequestHandler('tools/call', async (request, extra): Promise<CallToolResult> => {
    const signal = extra.mcpReq.signal
    try {
      switch (request.params.name) {
        case TOOLS.help.name: return await help(calls, deps, request.params.arguments, signal)
        case TOOLS.read.name: return await runCommand('read', calls, deps, request.params.arguments, signal)
        case TOOLS.write.name: return await runCommand('write', calls, deps, request.params.arguments, signal)
        default: return errorResult(`Atlassian has no tool named ${request.params.name}.`)
      }
    } catch (error) {
      return errorResult(error instanceof Error ? error.message : String(error))
    }
  })
  return server
}
