import type { IntegrationPrompt } from '@solus/contracts/integrations/prompts'


export interface ArgumentField {
  name: string
  description?: string
  required: boolean
}

export interface ArgumentValue {
  name: string
  value: string
}

export function missingArguments(fields: readonly ArgumentField[], values: readonly ArgumentValue[]): string[] {
  const filled = new Map(values.map((entry) => [entry.name, entry.value.trim()]))
  return fields.filter((field) => field.required && !filled.get(field.name)).map((field) => field.name)
}

export function filledArguments(values: readonly ArgumentValue[]): ArgumentValue[] {
  return values.map((entry) => ({ name: entry.name, value: entry.value.trim() })).filter((entry) => entry.value)
}

export function argumentHint(prompt: Pick<IntegrationPrompt, 'arguments'>): string {
  return prompt.arguments.map((argument) => (argument.required ? `<${argument.name}>` : `[${argument.name}]`)).join(' ')
}

export function promptFromLine(line: string, prompts: readonly IntegrationPrompt[]): { prompt: IntegrationPrompt; rest: string } | null {
  const text = line.trimStart()
  if (!text.startsWith('/')) return null
  const command = /^\S+/.exec(text)?.[0] ?? ''
  const prompt = prompts.find((candidate) => candidate.command === command)
  return prompt ? { prompt, rest: text.slice(command.length).trim() } : null
}

export type PromptStart =
  | { kind: 'send'; values: ArgumentValue[] }
  | { kind: 'form'; values: ArgumentValue[] }
  | { kind: 'refused'; message: string }

export function promptStart(prompt: IntegrationPrompt, rest: string): PromptStart {
  const fields = prompt.arguments
  if (fields.length === 0) return rest ? { kind: 'refused', message: `${prompt.command} takes no arguments.` } : { kind: 'send', values: [] }
  const values = fields.map((field, index) => ({ name: field.name, value: index === 0 ? rest : '' }))
  if (fields.length === 1 && missingArguments(fields, values).length === 0) return { kind: 'send', values: filledArguments(values) }
  return { kind: 'form', values }
}

export function promptsBesideCommands(prompts: readonly IntegrationPrompt[], commands: Iterable<string>): IntegrationPrompt[] {
  const taken = new Set(commands)
  return prompts.filter((prompt) => !taken.has(prompt.command))
}

export function templateArgumentFields(uriTemplate: string): ArgumentField[] | null {
  const fields: ArgumentField[] = []
  for (const match of uriTemplate.matchAll(/\{([^}]*)\}/g)) {
    const body = match[1] ?? ''
    const name = body.startsWith('+') ? body.slice(1) : body
    if (!/^[A-Za-z0-9_.%]+$/.test(name)) return null
    if (!fields.some((field) => field.name === name)) fields.push({ name, required: true })
  }
  return fields
}
