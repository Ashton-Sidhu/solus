import { z } from 'zod'
import type { AppDescriptor, AppJsonSchema, AppSignalDeclaration } from './apps'

export const SIGNAL_PLACEHOLDER = /\{\{\s*([^{}]+?)\s*\}\}/g

export interface DeclarationProblem {
  path: (string | number)[]
  message: string
}

const jsonObjectSchema = z.record(z.string(), z.json())
const jsonListSchema = z.array(z.json())
const namesSchema = z.array(z.string())

type JsonValue = z.infer<ReturnType<typeof z.json>>

function fieldsOf(schema: AppJsonSchema): AppJsonSchema | null {
  return jsonObjectSchema.safeParse(schema.properties).data ?? null
}

function payloadFieldExists(payload: AppJsonSchema, path: readonly string[]): boolean {
  let schema: AppJsonSchema = payload
  for (const [depth, name] of path.entries()) {
    const fields = fieldsOf(schema)
    if (!fields) return depth > 0
    const next = jsonObjectSchema.safeParse(fields[name])
    if (!next.success) return false
    schema = next.data
  }
  return true
}

function templateProblem(template: string, payload: AppJsonSchema): string | null {
  for (const [placeholder, path = ''] of template.matchAll(SIGNAL_PLACEHOLDER)) {
    const [root, ...fields] = path.split('.')
    if (root !== 'payload' || fields.length === 0) return `${placeholder} is not a field of the payload. Write {{payload.name}}.`
    if (!payloadFieldExists(payload, fields)) return `${placeholder} names no field of the payload schema.`
  }
  return template.replace(SIGNAL_PLACEHOLDER, '').includes('{{') ? 'A {{ has no matching }}.' : null
}

function templatesIn(value: JsonValue): string[] {
  const text = z.string().safeParse(value)
  if (text.success) return [text.data]
  const list = jsonListSchema.safeParse(value)
  if (list.success) return list.data.flatMap(templatesIn)
  const fields = jsonObjectSchema.safeParse(value)
  return fields.success ? Object.values(fields.data).flatMap(templatesIn) : []
}

function inputKeyProblems(input: AppJsonSchema, schema: AppJsonSchema, operation: string): string[] {
  const fields = fieldsOf(schema) ?? {}
  const takesOthers = schema.additionalProperties !== undefined && schema.additionalProperties !== false
  const required = namesSchema.safeParse(schema.required).data ?? []
  return [
    ...(takesOthers ? [] : Object.keys(input).filter((key) => !(key in fields)).map((key) => `The operation ${operation} takes no input named ${key}.`)),
    ...required.filter((key) => !(key in input)).map((key) => `The operation ${operation} needs the input ${key}.`),
  ]
}

export function signalNotificationProblems(signal: AppSignalDeclaration, operations: AppDescriptor['operations']): DeclarationProblem[] {
  const { notification, payload } = signal
  if (!notification) return []
  const problems: DeclarationProblem[] = []
  const check = (path: (string | number)[], template: string) => {
    const message = templateProblem(template, payload)
    if (message) problems.push({ path, message })
  }
  check(['thread'], notification.thread)
  check(['title'], notification.title)
  check(['text'], notification.text)
  if (notification.route !== undefined) check(['route'], notification.route)
  for (const [index, action] of notification.actions.entries()) {
    const path = ['actions', index]
    if (action.label.includes('{{')) problems.push({ path: [...path, 'label'], message: 'The label of an action is fixed text. It takes no {{payload}} value.' })
    const operation = operations.find((entry) => entry.name === action.operation)
    if (!operation) {
      problems.push({ path: [...path, 'operation'], message: `${action.operation} is not an operation of this app.` })
      continue
    }
    for (const message of inputKeyProblems(action.input, operation.input, operation.name)) problems.push({ path: [...path, 'input'], message })
    for (const [key, value] of Object.entries(action.input)) for (const template of templatesIn(value)) check([...path, 'input', key], template)
  }
  return problems
}
