import { z } from 'zod'
import type { AgentTool } from './agent-tool'

type JsonSchema = z.core.JSONSchema.JSONSchema

const NULL_SCHEMA = '{"type":"null"}'

function acceptsAnything(schema: JsonSchema['additionalProperties']): boolean {
  return schema === true || JSON.stringify(schema) === '{}'
}

function dropNullBranch(jsonSchema: JsonSchema): void {
  const branches = jsonSchema.anyOf
  if (!branches?.some((branch) => JSON.stringify(branch) === NULL_SCHEMA)) return
  const kept = branches.filter((branch) => JSON.stringify(branch) !== NULL_SCHEMA)
  delete jsonSchema.anyOf
  if (kept.length > 1) {
    jsonSchema.anyOf = kept
    return
  }
  const own = { ...jsonSchema }
  Object.assign(jsonSchema, kept[0], own)
}

function compactNode(jsonSchema: JsonSchema, optional: boolean): void {
  delete jsonSchema.default
  if (acceptsAnything(jsonSchema.additionalProperties)) delete jsonSchema.additionalProperties
  if (JSON.stringify(jsonSchema.propertyNames) === '{"type":"string"}') delete jsonSchema.propertyNames
  if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) delete jsonSchema.maximum
  if (jsonSchema.minimum === Number.MIN_SAFE_INTEGER) delete jsonSchema.minimum
  if (jsonSchema.minLength === 1) delete jsonSchema.minLength
  if (optional) dropNullBranch(jsonSchema)
}

export function compactToolSchema(fields: AgentTool['inputFields']): JsonSchema {
  const { $schema: _dialect, ...schema } = z.toJSONSchema(z.object(fields), {
    io: 'input',
    override: ({ zodSchema, jsonSchema }) => compactNode(jsonSchema, zodSchema._zod.optin === 'optional'),
  })
  return schema
}
