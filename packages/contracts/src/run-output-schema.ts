import { z } from 'zod'

const RUN_OUTPUT_SCHEMA_BYTES_MAX = 64 * 1024
const RUN_OUTPUT_SCHEMA_DEPTH_MAX = 64
const RUN_OUTPUT_SCHEMA_PARTS_MAX = 5_000
const RUN_OUTPUT_SCHEMA_BRANCHES_MAX = 8
const RUN_OUTPUT_SCHEMA_KEYWORDS_MAX = 200

export const runOutputJsonSchema = z.object({ type: z.literal('object') }).loose()
export type RunOutputJsonSchema = z.infer<typeof runOutputJsonSchema>

type Json = z.core.util.JSONType
type JsonObject = { [key: string]: Json }

const REFUSED_KEYWORDS = ['$id', '$anchor', '$dynamicRef', '$dynamicAnchor', '$recursiveRef', '$recursiveAnchor', 'pattern', 'patternProperties', 'uniqueItems', 'dependencies', 'additionalItems', 'unevaluatedProperties', 'unevaluatedItems'] as const
const BRANCHES = ['allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', 'contains', 'dependentSchemas'] as const
const LISTS_OF_VALUES = ['enum', 'required', 'dependentRequired'] as const
const ONE_SCHEMA = ['additionalItems', 'additionalProperties', 'contains', 'contentSchema', 'else', 'if', 'items', 'not', 'propertyNames', 'then', 'unevaluatedItems', 'unevaluatedProperties'] as const
const SCHEMA_LIST = ['allOf', 'anyOf', 'items', 'oneOf', 'prefixItems'] as const
const SCHEMA_MAP = ['$defs', 'definitions', 'dependencies', 'dependentSchemas', 'properties'] as const
const dialectSchema = z.string().regex(/^https?:\/\/json-schema\.org\/draft\/2020-12\/schema#?$/)
const referenceSchema = z.string().regex(/^#(?:\/|$)/)

const isObject = (value: Json | undefined): value is JsonObject => value instanceof Object && !Array.isArray(value)

class SchemaRefused extends Error {}

function isTooDeep(value: RunOutputJsonSchema): boolean {
  let level: unknown[] = [value]
  for (let depth = 0; depth <= RUN_OUTPUT_SCHEMA_DEPTH_MAX; depth += 1) {
    level = level.flatMap((item) => item instanceof Object ? Object.values(item) : [])
    if (level.length === 0) return false
  }
  return true
}

function targetOf(root: JsonObject, reference: Json): Json {
  const pointer = referenceSchema.safeParse(reference)
  if (!pointer.success) throw new SchemaRefused('has a `$ref` that does not start with `#/`. A schema refers only to its own parts.')
  let target: Json | undefined = root
  for (const part of pointer.data.split('/').slice(1)) {
    const key = decodedPointer(part)
    if (Array.isArray(target)) target = Object.hasOwn(target, key) ? target[Number(key)] : undefined
    else target = isObject(target) && Object.hasOwn(target, key) ? target[key] : undefined
  }
  if (target === undefined) throw new SchemaRefused('has a `$ref` to a part that the schema does not have.')
  return target
}

function decodedPointer(part: string): string {
  try {
    return decodeURIComponent(part).replaceAll('~1', '/').replaceAll('~0', '~')
  } catch {
    return part
  }
}

function partsOf(schema: JsonObject): Json[] {
  const parts: Json[] = []
  for (const keyword of ONE_SCHEMA) if (Object.hasOwn(schema, keyword) && !Array.isArray(schema[keyword])) parts.push(schema[keyword]!)
  for (const keyword of SCHEMA_LIST) {
    const list = Object.hasOwn(schema, keyword) ? schema[keyword] : undefined
    if (Array.isArray(list)) parts.push(...list)
  }
  for (const keyword of SCHEMA_MAP) {
    const map = Object.hasOwn(schema, keyword) ? schema[keyword] : undefined
    if (isObject(map)) parts.push(...Object.values(map).filter((part) => !Array.isArray(part)))
  }
  return parts
}

function sizeOf(value: Json | undefined): number {
  if (Array.isArray(value)) return value.length
  return isObject(value) ? Object.keys(value).length : 1
}

function keywordsOf(schema: JsonObject): number {
  const listed = [...LISTS_OF_VALUES, ...SCHEMA_MAP]
  return Object.keys(schema).length + listed.reduce((total, keyword) => total + (Object.hasOwn(schema, keyword) ? sizeOf(schema[keyword]) : 0), 0)
}

function branchesOf(schema: JsonObject): number {
  return BRANCHES.reduce((total, keyword) => total + (Object.hasOwn(schema, keyword) ? sizeOf(schema[keyword]) : 0), 0)
}

function checkForm(root: JsonObject): void {
  const open = new Set<JsonObject>()
  let count = 0
  let keywords = 0
  let branches = 0
  const visit = (part: Json): void => {
    if (part === true || part === false) {
      keywords += 1
      if (keywords > RUN_OUTPUT_SCHEMA_KEYWORDS_MAX) throw new SchemaRefused(`has more than ${RUN_OUTPUT_SCHEMA_KEYWORDS_MAX} keywords, property names, and listed values, with its references.`)
      return
    }
    if (!isObject(part)) throw new SchemaRefused('has a part that is not a JSON Schema.')
    if (open.has(part)) throw new SchemaRefused('refers to itself. Solus takes no recursive schema.')
    count += 1
    if (count > RUN_OUTPUT_SCHEMA_PARTS_MAX || open.size > RUN_OUTPUT_SCHEMA_DEPTH_MAX) throw new SchemaRefused(`is too large with its references. It can have ${RUN_OUTPUT_SCHEMA_PARTS_MAX} parts and ${RUN_OUTPUT_SCHEMA_DEPTH_MAX} levels.`)
    const refused = REFUSED_KEYWORDS.find((keyword) => Object.hasOwn(part, keyword))
    if (refused) throw new SchemaRefused(`has the keyword \`${refused}\`, which Solus does not take.`)
    keywords += keywordsOf(part)
    branches += branchesOf(part)
    if (keywords > RUN_OUTPUT_SCHEMA_KEYWORDS_MAX) throw new SchemaRefused(`has more than ${RUN_OUTPUT_SCHEMA_KEYWORDS_MAX} keywords, property names, and listed values, with its references.`)
    if (branches > RUN_OUTPUT_SCHEMA_BRANCHES_MAX) throw new SchemaRefused(`has more than ${RUN_OUTPUT_SCHEMA_BRANCHES_MAX} branches (\`allOf\`, \`anyOf\`, \`oneOf\`, \`not\`, \`if\`, \`then\`, \`else\`, \`contains\`, \`dependentSchemas\`), with its references.`)
    open.add(part)
    if (Object.hasOwn(part, '$ref')) visit(targetOf(root, part.$ref!))
    for (const child of partsOf(part)) visit(child)
    open.delete(part)
  }
  visit(root)
}

export function outputSchemaProblem(schema: RunOutputJsonSchema): string | null {
  if (isTooDeep(schema)) return `\`output.schema\` has more than ${RUN_OUTPUT_SCHEMA_DEPTH_MAX} levels.`
  const text = JSON.stringify(schema)
  if (new TextEncoder().encode(text).length > RUN_OUTPUT_SCHEMA_BYTES_MAX) return `\`output.schema\` has more than ${RUN_OUTPUT_SCHEMA_BYTES_MAX} bytes.`
  const root: JsonObject = JSON.parse(text)
  const { $schema: dialect } = root
  if (dialect !== undefined && !dialectSchema.safeParse(dialect).success) return '`output.schema` names a `$schema` that Solus does not know. Use JSON Schema 2020-12.'
  try {
    checkForm(root)
    return null
  } catch (error) {
    if (error instanceof SchemaRefused) return `\`output.schema\` ${error.message}`
    throw error
  }
}
