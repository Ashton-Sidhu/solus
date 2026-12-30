import type { Integration, IntegrationEnvValue, IntegrationLaunch, IntegrationCommandCreateRequest, IntegrationPlace, IntegrationUpdateRequest } from '@solus/contracts/integration-types'
import { splitCommandLine } from '@solus/contracts/integrations/command-line'
import { checkCommandDraft, COMMAND_ADMIN_ONLY, type CommandDraftField } from '@solus/contracts/integrations/command-server'
import { mcpStore } from '../../../contexts/mcp'
import { McpArguments } from './mcp-arguments.svelte'
import { McpEnvRows } from './mcp-env-rows.svelte'

export interface CommandFormProblem {
  field: CommandDraftField | 'form'
  reason: string
}

export function envNamesOf(integration: Pick<Integration, 'auth'>): string[] {
  return integration.auth.kind === 'env' ? integration.auth.names : []
}

function sameLaunch(a: IntegrationLaunch | undefined, b: IntegrationLaunch): boolean {
  return !!a && a.command === b.command && a.cwd === b.cwd && a.args.length === b.args.length && a.args.every((arg, index) => arg === b.args[index])
}

export class McpCommandForm extends McpEnvRows {
  name = $state('')
  line = $state('')
  command = $state('')
  readonly args: McpArguments
  cwd = $state('')
  problem = $state<CommandFormProblem | null>(null)
  isSaving = $state(false)

  constructor(
    private readonly serverId: string,
    private readonly mayRunCommands: () => boolean,
    readonly editing: Integration | null = null,
    private readonly place?: IntegrationPlace,
  ) {
    super()
    this.args = new McpArguments(editing?.launch?.args)
    if (editing?.launch) {
      this.command = editing.launch.command
      this.cwd = editing.launch.cwd ?? ''
      this.setVariables(envNamesOf(editing).map((name) => ({ name })))
    }
  }

  get refusal(): string | null {
    return this.mayRunCommands() ? null : COMMAND_ADMIN_ONLY
  }

  get preview(): Pick<IntegrationLaunch, 'command' | 'args'> | null {
    const split = this.line.trim() ? splitCommandLine(this.line) : null
    return split?.ok ? split.launch : null
  }

  get lineProblem(): string | null {
    if (!this.line.trim()) return null
    const split = splitCommandLine(this.line)
    return split.ok ? null : split.reason
  }

  get hasValues(): boolean {
    return this.envRows.some((row) => row.value.length > 0)
  }

  get dropsSavedNames(): boolean {
    if (!this.editing) return false
    const names = new Set(this.envRows.map((row) => row.name.trim()))
    return envNamesOf(this.editing).some((name) => !names.has(name))
  }

  problemOf(field: CommandFormProblem['field']): string | null {
    return this.problem?.field === field ? this.problem.reason : null
  }

  takeValues(): IntegrationEnvValue[] | null {
    const values = this.names.map((name) => ({ name, value: this.envRows.find((row) => row.name.trim() === name)?.value ?? '' }))
    for (const row of this.envRows) row.value = ''
    return values.some((value) => value.value.length > 0) ? values : null
  }

  async save(existing: Integration | null = this.editing): Promise<Integration | null> {
    const refusal = this.refusal
    if (refusal) {
      this.problem = { field: 'form', reason: refusal }
      return null
    }
    const { cwd, envNames } = this
    const check = checkCommandDraft(this.editing
      ? { launch: { command: this.command.trim(), args: this.args.values }, cwd, envNames }
      : { name: this.name, line: this.line, cwd, envNames })
    if (!check.ok) {
      this.problem = { field: check.field, reason: check.reason }
      return null
    }
    this.problem = null
    const namesChanged = !existing || envNamesOf(existing).join('\u0000') !== check.envNames.join('\u0000')
    if (existing && sameLaunch(existing.launch, check.launch) && !namesChanged && (this.editing || existing.name === check.name)) return existing
    this.isSaving = true
    let saved: Integration | null
    if (existing) {
      const update: IntegrationUpdateRequest = { id: existing.id, launch: check.launch }
      if (namesChanged) update.envNames = check.envNames
      if (!this.editing && existing.name !== check.name) update.name = check.name
      saved = await mcpStore.integrations.update(this.serverId, update)
    } else {
      const create: IntegrationCommandCreateRequest = { name: check.name, launch: check.launch, envNames: check.envNames }
      if (this.place) Object.assign(create, this.place)
      saved = await mcpStore.integrations.create(this.serverId, create)
    }
    this.isSaving = false
    if (!saved) {
      this.problem = { field: 'form', reason: mcpStore.integrations.states.get(this.serverId)?.writeError || 'The host did not save the command.' }
      mcpStore.integrations.clearWriteError(this.serverId)
    }
    return saved
  }
}
