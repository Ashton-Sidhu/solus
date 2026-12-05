import type { Integration, IntegrationEnvValue, IntegrationLaunch, IntegrationCommandCreateRequest, IntegrationPlace, IntegrationUpdateRequest } from '@solus/contracts/integration-types'
import { splitCommandLine } from '@solus/contracts/integrations/command-line'
import { checkCommandDraft, commandDraftOf, COMMAND_ADMIN_ONLY, parseEnvNames, type CommandDraftField } from '@solus/contracts/integrations/command-server'
import { mcpStore } from '../../../contexts/mcp'

export interface EnvVariableRow {
  readonly id: number
  name: string
  value: string
}

let nextRowId = 0

export interface CommandFormProblem {
  field: CommandDraftField | 'form'
  reason: string
}

export function envNamesOf(integration: Pick<Integration, 'auth'>): string[] {
  return integration.auth.kind === 'env' ? integration.auth.names : []
}

function newRow(name: string, value: string): EnvVariableRow {
  nextRowId += 1
  return { id: nextRowId, name, value }
}

function sameLaunch(a: IntegrationLaunch | undefined, b: IntegrationLaunch): boolean {
  return !!a && a.command === b.command && a.cwd === b.cwd && a.args.length === b.args.length && a.args.every((arg, index) => arg === b.args[index])
}

export class McpCommandForm {
  name = $state('')
  line = $state('')
  cwd = $state('')
  envRows = $state<EnvVariableRow[]>([])
  problem = $state<CommandFormProblem | null>(null)
  isSaving = $state(false)

  constructor(
    private readonly serverId: string,
    private readonly mayRunCommands: () => boolean,
    readonly editing: Integration | null = null,
    private readonly place?: IntegrationPlace,
  ) {
    if (editing?.launch) {
      const draft = commandDraftOf(editing.launch, envNamesOf(editing))
      this.line = draft.line
      this.cwd = draft.cwd
      this.envNames = draft.envNames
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

  get envNames(): string {
    return this.envRows.map((row) => row.name.trim()).filter(Boolean).join(', ')
  }

  set envNames(text: string) {
    const kept = new Map(this.envRows.map((row) => [row.name.trim(), row.value]))
    this.envRows = text.split(/[\s,]+/).filter(Boolean).map((name) => newRow(name, kept.get(name) ?? ''))
  }

  setVariables(variables: readonly { name: string; value?: string }[]): void {
    this.envRows = variables.map((variable) => newRow(variable.name, variable.value ?? ''))
  }

  addVariable(name = '', value = ''): EnvVariableRow {
    this.envRows.push(newRow(name, value))
    return this.envRows[this.envRows.length - 1]
  }

  removeVariable(id: number): void {
    const index = this.envRows.findIndex((row) => row.id === id)
    if (index >= 0) this.envRows.splice(index, 1)
  }

  pasteVariables(intoId: number, variables: readonly IntegrationEnvValue[]): void {
    const [first, ...rest] = variables
    const into = this.envRows.find((row) => row.id === intoId)
    if (!first || !into) return
    into.name = first.name
    into.value = first.value
    for (const variable of rest) {
      const named = this.envRows.find((row) => row.name.trim() === variable.name)
      if (named) named.value = variable.value
      else this.addVariable(variable.name, variable.value)
    }
  }

  rowProblem(row: EnvVariableRow): string | null {
    const name = row.name.trim()
    if (!name) return row.value ? 'Give this value a name.' : null
    const parsed = parseEnvNames(name)
    if (!parsed.ok) return parsed.reason
    const first = this.envRows.find((other) => other.name.trim() === name)
    return first && first.id !== row.id ? `${name} is named twice.` : null
  }

  get hasValues(): boolean {
    return this.envRows.some((row) => row.value.length > 0)
  }

  get names(): string[] {
    const parsed = parseEnvNames(this.envNames)
    return parsed.ok ? parsed.names : []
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
    const check = checkCommandDraft({ name: this.editing ? undefined : this.name, line: this.line, cwd: this.cwd, envNames: this.envNames })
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
