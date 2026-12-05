import { z } from 'zod'
import type { AppJsonSchema, AppOperation, AppOperationAgentSetting } from '@solus/contracts/apps'


export const OPERATION_AGENT_SETTINGS: readonly { setting: AppOperationAgentSetting; label: string; detail: string }[] = [
  { setting: 'ask', label: 'Ask first', detail: 'An agent asks you before each call. An app outside Solus needs full access.' },
  { setting: 'run', label: 'Run', detail: 'An agent calls it as a tool.' },
  { setting: 'off', label: 'Off', detail: 'No agent can call it. Its UI, schedules, and webhooks still can.' },
]

export function operationAgentSettingLabel(setting: AppOperationAgentSetting): string {
  return OPERATION_AGENT_SETTINGS.find((entry) => entry.setting === setting)?.label ?? setting
}

export function operationKindLabel(kind: AppOperation['kind']): string {
  return kind === 'query' ? 'Reads' : 'Writes'
}

export interface OperationField {
  name: string
  type: string
  required: boolean
  description: string | null
}

type SchemaValue = string | number | boolean | null

export interface OperationSchemaNode {
  type?: string[]
  enum?: SchemaValue[]
  const?: SchemaValue
  description?: string
  default?: SchemaValue
  properties?: { [name: string]: OperationSchemaNode }
  required?: string[]
  items?: OperationSchemaNode
  anyOf?: OperationSchemaNode[]
  oneOf?: OperationSchemaNode[]
}

const schemaValueSchema = z.union([z.string(), z.number(), z.boolean(), z.null()])
const schemaNodeSchema: z.ZodType<OperationSchemaNode> = z.lazy(() =>
  z.object({
    type: z.union([z.string().transform((type) => [type]), z.array(z.string())]).optional().catch(undefined),
    enum: z.array(schemaValueSchema).optional().catch(undefined),
    const: schemaValueSchema.optional().catch(undefined),
    description: z.string().trim().min(1).optional().catch(undefined),
    default: schemaValueSchema.optional().catch(undefined),
    properties: z.record(z.string(), schemaNodeSchema).optional().catch(undefined),
    required: z.array(z.string()).optional().catch(undefined),
    items: schemaNodeSchema.optional().catch(undefined),
    anyOf: z.array(schemaNodeSchema).optional().catch(undefined),
    oneOf: z.array(schemaNodeSchema).optional().catch(undefined),
  }),
)

export function operationSchemaNode(schema: AppJsonSchema): OperationSchemaNode {
  return schemaNodeSchema.catch({}).parse(schema)
}

export function operationFields(schema: AppJsonSchema | undefined): OperationField[] | null {
  if (!schema || Object.keys(schema).length === 0) return []
  const node = operationSchemaNode(schema)
  if (!node.properties) return node.type?.includes('object') ? [] : null
  const required = new Set(node.required ?? [])
  return Object.entries(node.properties).map(([name, property]) => ({
    name,
    type: typeText(property),
    required: required.has(name),
    description: property.description ?? null,
  }))
}

export function operationInputTemplate(schema: AppJsonSchema): string {
  const root = operationSchemaNode(schema)
  const required = new Set(root.required ?? [])
  const entries = Object.entries(root.properties ?? {})
    .filter(([name, property]) => required.has(name) || !hasRequiredSubfields(property))
    .map(([name, property]) => [name, emptyValue(property, 0)] as const)
  return entries.length === 0 ? '{}' : JSON.stringify(Object.fromEntries(entries), null, 2)
}

export function operationTimeLimitText(timeoutSeconds: number | undefined): string {
  const seconds = timeoutSeconds ?? 60
  return seconds >= 120 && seconds % 60 === 0 ? `${seconds / 60} min` : `${seconds} s`
}

const TYPE_NAMES = {
  string: 'text',
  number: 'number',
  integer: 'whole number',
  boolean: 'yes or no',
  object: 'object',
  null: 'nothing',
} satisfies { [type: string]: string }

function isNamedType(type: string): type is keyof typeof TYPE_NAMES {
  return type in TYPE_NAMES
}

function typeText(node: OperationSchemaNode): string {
  if (node.enum) return `one of ${node.enum.map(String).join(', ')}`
  if (node.const !== undefined) return String(node.const)
  const options = node.anyOf ?? node.oneOf
  if (options) return [...new Set(options.map(typeText))].join(' or ')
  if (!node.type || node.type.length === 0) return 'any value'
  return node.type.map((type) => (type === 'array' ? `list of ${typeText(node.items ?? {})}` : isNamedType(type) ? TYPE_NAMES[type] : type)).join(' or ')
}

type EmptyValue = SchemaValue | EmptyValue[] | { [key: string]: EmptyValue }

const MAX_TEMPLATE_DEPTH = 4

function isNullOnly(node: OperationSchemaNode): boolean {
  return node.const === null || (node.type?.length === 1 && node.type[0] === 'null')
}

function hasRequiredSubfields(node: OperationSchemaNode): boolean {
  if (node.properties && (node.required?.length ?? 0) > 0) return true
  const options = node.anyOf ?? node.oneOf
  if (!options) return false
  return options.some((option) => !isNullOnly(option) && hasRequiredSubfields(option))
}

function emptyObject(node: OperationSchemaNode, depth: number): { [key: string]: EmptyValue } {
  const { properties, required } = node
  if (!properties || !required?.length || depth >= MAX_TEMPLATE_DEPTH) return {}
  return Object.fromEntries(
    required
      .filter((name) => name in properties)
      .map((name) => [name, emptyValue(properties[name], depth + 1)] as const),
  )
}

const SCALAR_DEFAULTS = {
  string: '',
  number: 0,
  integer: 0,
  boolean: false,
} satisfies { [type: string]: EmptyValue }

function isScalarType(type: string): type is keyof typeof SCALAR_DEFAULTS {
  return type in SCALAR_DEFAULTS
}

function emptyValue(node: OperationSchemaNode, depth: number): EmptyValue {
  if (node.default !== undefined) return node.default
  if (node.const !== undefined) return node.const
  if (node.enum?.length) return node.enum[0]
  const options = node.anyOf ?? node.oneOf
  if (options?.length && depth < MAX_TEMPLATE_DEPTH) {
    return emptyValue(options.find((option) => !isNullOnly(option)) ?? options[0], depth + 1)
  }
  const type = node.type?.find((entry) => entry !== 'null')
  if (type && isScalarType(type)) return SCALAR_DEFAULTS[type]
  if (type === 'array') return []
  if (type === 'object' || node.properties) return emptyObject(node, depth)
  return null
}

export interface OperationCallers {
  hasUi: boolean
  schedules: number
  webhooks: number
  workflows: number
  agentAccess: boolean
}

export function operationCallersText(callers: OperationCallers): string {
  const counted = (count: number, noun: string) => (count === 1 ? `1 ${noun}` : `${count} ${noun}s`)
  const names = [
    ...(callers.hasUi ? ['Its UI'] : []),
    ...(callers.schedules > 0 ? [counted(callers.schedules, 'schedule')] : []),
    ...(callers.webhooks > 0 ? [counted(callers.webhooks, 'webhook')] : []),
    ...(callers.workflows > 0 ? [counted(callers.workflows, 'workflow')] : []),
    ...(callers.agentAccess ? ['agents on this host'] : []),
  ]
  if (names.length === 0) return 'Nothing calls them yet.'
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
  const isOneThing = names.length === 1 && (callers.hasUi || list.startsWith('1 '))
  return `${list.charAt(0).toUpperCase()}${list.slice(1)} ${isOneThing ? 'calls' : 'call'} them.`
}
