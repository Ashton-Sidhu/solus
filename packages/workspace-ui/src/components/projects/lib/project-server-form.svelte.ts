import { launchProblem, parseEnvNames } from '@solus/contracts/integrations/command-server'
import { PROJECT_SERVER_NAME_MAX, projectServerName } from '@solus/contracts/integrations/project-server'
import type { ProjectMcpServer } from '@solus/contracts/shared-projects'
import { customUrlProblem } from '../../settings/lib/integration-labels'
import { McpArguments } from '../../settings/lib/mcp-arguments.svelte'
import { McpEnvRows } from '../../settings/lib/mcp-env-rows.svelte'
import { isSameServer, serverClash, serverEditNote } from './project-mcp-offers'
import type { ProjectSetupSaves } from './project-setup-saves.svelte'

const PROJECT_ARG_LENGTH_MAX = 1024

type FormField = 'name' | 'target' | 'variables' | 'form'

export class ProjectServerForm extends McpEnvRows {
  name = $state('')
  url = $state('')
  command = $state('')
  readonly args: McpArguments
  problem = $state<{ field: FormField; reason: string } | null>(null)
  isSaving = $state(false)
  readonly server = $derived.by(() => this.read())

  constructor(readonly previous: ProjectMcpServer, private readonly held: () => readonly ProjectMcpServer[]) {
    super()
    this.name = previous.name
    this.url = previous.kind === 'url' ? previous.url : ''
    this.command = previous.kind === 'command' ? previous.command : ''
    this.args = new McpArguments(previous.kind === 'command' ? previous.args : [])
    this.setVariables(previous.variables.map((name) => ({ name })))
  }

  private read(): ProjectMcpServer {
    const name = this.name.trim()
    const variables = this.envRows.map((row) => row.name.trim()).filter(Boolean)
    return this.previous.kind === 'url'
      ? { kind: 'url', name, url: this.url.trim(), variables }
      : { kind: 'command', name, command: this.command.trim(), args: this.args.values, variables }
  }

  get note(): string | null {
    return serverEditNote(this.previous, this.server)
  }

  problemOf(field: FormField): string | null {
    return this.problem?.field === field ? this.problem.reason : null
  }

  async save(saves: ProjectSetupSaves): Promise<boolean> {
    const { server } = this
    this.problem = problemIn(server) ?? serverClash(server, this.held().filter((other) => other.name !== this.previous.name))
    if (this.problem) return false
    if (isSameServer(this.previous, server)) return true
    this.isSaving = true
    const refusal = await saves.replaceServer(this.previous, server)
    this.isSaving = false
    if (refusal) this.problem = { field: 'form', reason: refusal }
    return !refusal
  }
}

function problemIn(server: ProjectMcpServer): ProjectServerForm['problem'] {
  if (!server.name) return { field: 'name', reason: 'Type a name.' }
  if (server.name.length > PROJECT_SERVER_NAME_MAX) return { field: 'name', reason: `Use at most ${PROJECT_SERVER_NAME_MAX} characters.` }
  if (projectServerName(server.name) !== server.name) return { field: 'name', reason: 'Use letters, digits, single spaces, and . _ - only, and start with a letter or a digit.' }
  const target = server.kind === 'url' ? customUrlProblem(server.url) : launchProblem(server, PROJECT_ARG_LENGTH_MAX)
  if (target) return { field: 'target', reason: target }
  const names = parseEnvNames(server.variables.join(' '))
  if (!names.ok) return { field: 'variables', reason: names.reason }
  return server.variables.length > 32 ? { field: 'variables', reason: 'Name at most 32 variables.' } : null
}
