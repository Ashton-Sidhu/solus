import type { IntegrationEnvValue } from '@solus/contracts/integration-types'
import { parseEnvNames } from '@solus/contracts/integrations/command-server'

export interface EnvVariableRow {
  readonly id: number
  name: string
  value: string
}

let nextRowId = 0

function newRow(name: string, value: string): EnvVariableRow {
  nextRowId += 1
  return { id: nextRowId, name, value }
}

export class McpEnvRows {
  envRows = $state<EnvVariableRow[]>([])
  readonly envNames = $derived(this.envRows.map((row) => row.name.trim()).filter(Boolean).join(', '))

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

  get names(): string[] {
    const parsed = parseEnvNames(this.envNames)
    return parsed.ok ? parsed.names : []
  }
}
