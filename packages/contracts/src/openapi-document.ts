import { z } from 'zod'
import { PROBLEM_CONTENT_TYPE } from './problem'

export interface ApiOperation {
  method: 'get' | 'post' | 'patch' | 'put' | 'delete'
  path: string
  tag: string
  summary: string
  description?: string
  query?: z.ZodObject
  body?: z.ZodType
  response?: z.ZodType
  responseType?: string
  eventData?: z.ZodType
  noContent?: string
  status: 200 | 201 | 202 | 204
  errors?: readonly ApiErrorStatus[]
  idempotencyKey?: 'required' | 'none'
  ifMatch?: 'required' | 'optional' | 'none'
  ifNoneMatch?: true
  lastEventId?: true
  entityTag?: true
  location?: true
  scope?: string
  role?: string
  security?: readonly string[]
}

export const API_ERROR_RESPONSES = {
  400: { name: 'BadRequest', description: 'The request is not valid.' },
  401: { name: 'Unauthorized', description: 'The request has no valid credential.' },
  403: { name: 'Forbidden', description: 'The credential does not permit this operation.' },
  404: { name: 'NotFound', description: 'The resource does not exist, or the caller cannot open it.' },
  409: { name: 'Conflict', description: 'The request does not agree with the present state of the resource, or the idempotency key was used for a different request.' },
  412: { name: 'PreconditionFailed', description: 'The resource changed after the caller read it. Read it again, then send the change with its new version.' },
  413: { name: 'PayloadTooLarge', description: 'The request body is too large.' },
  422: { name: 'UnprocessableContent', description: 'Each field of the request is valid, but the fields do not go together, or the server cannot do what they ask.' },
  428: { name: 'PreconditionRequired', description: 'The request has no If-Match header.' },
  429: { name: 'TooManyRequests', description: 'The caller sent too many requests. Wait for the time in Retry-After.' },
  500: { name: 'InternalServerError', description: 'The server could not complete the request.' },
  501: { name: 'NotImplemented', description: 'This server does not have this operation.' },
  502: { name: 'BadGateway', description: 'A service that the server uses gave an error.' },
  503: { name: 'ServiceUnavailable', description: 'The service is busy or not available. Try again after the time in Retry-After.' },
} as const
export type ApiErrorStatus = keyof typeof API_ERROR_RESPONSES

interface ApiDocumentOptions {
  info: { title: string; version: string; description: string }
  servers: readonly { url: string; description: string; variables?: Readonly<Record<string, { default: string; description: string }>> }[]
  tags: readonly { name: string; description: string }[]
  pathPrefix: string
  operations: Readonly<Record<string, ApiOperation>>
  components: Readonly<Record<string, z.ZodType>>
  pathParameters: Readonly<Record<string, z.ZodType>>
  queryParameters: Readonly<Record<string, z.ZodType>>
  headerParameters?: Readonly<Record<string, HeaderParameter>>
  securitySchemes: Readonly<Record<string, SecurityScheme>>
  defaultSecurity: readonly string[]
}

type JsonSchema = z.core.JSONSchema.JSONSchema

interface HeaderParameter { name: string; description: string; required: boolean; schema: JsonSchema }

type SecurityScheme =
  | { type: 'http'; scheme: 'bearer'; bearerFormat?: string; description: string }
  | { type: 'apiKey'; in: 'cookie'; name: string; description: string }
  | { type: 'oauth2'; description: string; flows: { authorizationCode: { authorizationUrl: string; tokenUrl: string; refreshUrl: string; scopes: Readonly<Record<string, string>> } } }
  | { type: 'oauth2'; description: string; flows: { clientCredentials: { tokenUrl: string; scopes: Readonly<Record<string, string>> } } }

interface Reference { $ref: string }

const reference = (kind: 'schemas' | 'parameters' | 'responses' | 'headers', name: string): Reference => ({ $ref: `#/components/${kind}/${name}` })
const withoutNoise = ({ jsonSchema }: { jsonSchema: z.core.JSONSchema.BaseSchema }) => {
  if (jsonSchema.format === 'date-time') delete jsonSchema.pattern
  if (jsonSchema.maximum === Number.MAX_SAFE_INTEGER) delete jsonSchema.maximum
  if (jsonSchema.minimum === Number.MIN_SAFE_INTEGER) delete jsonSchema.minimum
}
const valueSchemaOf = (schema: z.core.$ZodType): z.core.$ZodType =>
  schema instanceof z.ZodOptional || schema instanceof z.ZodDefault ? valueSchemaOf(schema.unwrap()) : schema
function queryFieldsOf(query: z.ZodObject): [string, z.core.$ZodType][] {
  const fields = new Map<string | number, z.core.$ZodType>()
  const { properties } = z.toJSONSchema(query, {
    override: ({ zodSchema, path: [place, name, ...deeper] }) => {
      if (place === 'properties' && name !== undefined && !deeper.length) fields.set(name, zodSchema)
    },
  })
  return Object.keys(properties ?? {}).map((name) => {
    const field = fields.get(name)
    if (!field) throw new Error(`The query field ${name} uses the schema object of another field. Give it its own schema.`)
    return [name, field]
  })
}
const pascalCase = (name: string) => name.charAt(0).toUpperCase() + name.slice(1)

const IF_MATCH = { name: 'If-Match', schema: { type: 'string', pattern: '^"[^"\\r\\n]+"$' } } satisfies Pick<HeaderParameter, 'name' | 'schema'>

const REQUEST_HEADERS = {
  IdempotencyKey: {
    name: 'Idempotency-Key', required: true, schema: { type: 'string', minLength: 16, maxLength: 128 },
    description: 'A new random value for each new request, such as a UUID. Send the same value to send the same request again: the server does the work one time and gives the same result. A key is kept for 24 hours.',
  },
  IfMatch: {
    ...IF_MATCH, required: true,
    description: 'The `version` of the resource that the caller read, in double quotation marks. This is also the value of the ETag header.',
  },
  OptionalIfMatch: {
    ...IF_MATCH, required: false,
    description: 'The `version` of the resource that the caller read, in double quotation marks. Without it, the server makes the change in the present version.',
  },
  IfNoneMatch: {
    name: 'If-None-Match', required: false, schema: { type: 'string' },
    description: 'The ETag of an earlier response. The answer is 304 with no body when nothing changed.',
  },
  LastEventId: {
    name: 'Last-Event-ID', required: false, schema: { type: 'string', pattern: '^[1-9][0-9]{0,8}$' },
    description: 'The `id` of the last event that the caller has. The stream starts after it. Without it, the stream starts at the first event.',
  },
} satisfies Record<string, HeaderParameter>

const RESPONSE_HEADERS = {
  ETag: { description: 'The version of the response, in double quotation marks.', schema: { type: 'string' } },
  Location: { description: 'The path of the new resource.', schema: { type: 'string' } },
  RetryAfter: { description: 'The number of seconds to wait before the next request.', schema: { type: 'integer', minimum: 1 } },
  RequestId: { description: 'The id of the request. Give it to support when you report a problem.', schema: { type: 'string' } },
} as const

const REQUEST_ID_HEADER = { 'X-Request-Id': reference('headers', 'RequestId') }

const requestHeadersOf = (operation: ApiOperation): (keyof typeof REQUEST_HEADERS)[] => [
  ...(operation.idempotencyKey === 'required' ? ['IdempotencyKey' as const] : []),
  ...(operation.ifMatch === 'required' ? ['IfMatch' as const] : []),
  ...(operation.ifMatch === 'optional' ? ['OptionalIfMatch' as const] : []),
  ...(operation.ifNoneMatch ? ['IfNoneMatch' as const] : []),
  ...(operation.lastEventId ? ['LastEventId' as const] : []),
]

function statusesOf(operation: ApiOperation, isPublic: boolean): ApiErrorStatus[] {
  const statuses = new Set<ApiErrorStatus>([400, 429, 500, 503, ...operation.errors ?? []])
  if (!isPublic) statuses.add(401).add(403)
  if (operation.path.includes(':')) statuses.add(404)
  if (operation.body) statuses.add(413)
  if (operation.idempotencyKey === 'required') statuses.add(409)
  if (operation.ifMatch && operation.ifMatch !== 'none') statuses.add(412)
  if (operation.ifMatch === 'required') statuses.add(428)
  return [...statuses].sort((a, b) => a - b)
}

export function apiOpenApiDocument(options: ApiDocumentOptions) {
  const registry = z.registry<{ id: string }>()
  for (const [id, schema] of Object.entries(options.components)) registry.add(schema, { id })
  const { schemas } = z.toJSONSchema(registry, {
    target: 'draft-2020-12', io: 'input', override: withoutNoise, uri: id => reference('schemas', id).$ref,
  })
  const componentName = (schema: z.ZodType, operationId: string): string => {
    const name = registry.get(schema)?.id
    if (!name) throw new Error(`A schema of ${operationId} has no name in the API components.`)
    return name
  }
  const parameterSchema = (schema: z.core.$ZodType): JsonSchema => {
    const { $schema: _dialect, description: _description, ...json } = z.toJSONSchema(schema, {
      target: 'draft-2020-12', io: 'output',
      override: ({ zodSchema, jsonSchema }) => {
        withoutNoise({ jsonSchema })
        const name = registry.get(valueSchemaOf(zodSchema))?.id
        if (!name) return
        for (const key of Object.keys(jsonSchema)) if (key !== 'default') delete jsonSchema[key]
        jsonSchema.$ref = reference('schemas', name).$ref
      },
    })
    return json
  }
  const sharedQuery = new Map<z.core.$ZodType, string>(Object.entries(options.queryParameters).map(([name, schema]) => [schema, name]))
  const queryParameter = (name: string, schema: z.core.$ZodType) => {
    const description = z.globalRegistry.get(schema)?.description
    return {
      name, in: 'query', required: !z.safeParse(schema, undefined).success,
      ...(description && { description }),
      schema: parameterSchema(schema),
      ...(parameterSchema(schema).type === 'array' && { style: 'form', explode: false }),
    }
  }

  const paths: Record<string, Record<string, ReturnType<typeof describe>>> = {}
  const describe = (operationId: string, operation: ApiOperation) => {
    const security = operation.security ?? options.defaultSecurity
    const query = operation.query ? queryFieldsOf(operation.query) : []
    const headers = [
      ...requestHeadersOf(operation),
      ...(security.length ? Object.keys(options.headerParameters ?? {}) : []),
    ]
    const parameters = [
      ...[...operation.path.matchAll(/:([A-Za-z]+)/g)].map(match => reference('parameters', pascalCase(match[0].slice(1)))),
      ...query.map(([name, schema]) => {
        const shared = sharedQuery.get(schema)
        return shared ? reference('parameters', shared) : queryParameter(name, schema)
      }),
      ...headers.map(name => reference('parameters', name)),
    ]
    const success = {
      description: operation.response || operation.responseType ? 'The request succeeded.' : 'The request succeeded. The response has no body.',
      headers: {
        ...REQUEST_ID_HEADER,
        ...((operation.entityTag || operation.ifNoneMatch) && { ETag: reference('headers', 'ETag') }),
        ...(operation.location && { Location: reference('headers', 'Location') }),
      },
      ...(operation.response && { content: { 'application/json': { schema: reference('schemas', componentName(operation.response, operationId)) } } }),
      ...(operation.responseType && { content: { [operation.responseType]: { schema: operation.eventData ? reference('schemas', componentName(operation.eventData, operationId)) : {} } } }),
    }
    return {
      operationId, tags: [operation.tag], summary: operation.summary,
      ...(operation.description && { description: operation.description }),
      ...(operation.scope && { 'x-required-scope': operation.scope }),
      ...(operation.role && { 'x-required-role': operation.role }),
      parameters,
      ...(operation.body && { requestBody: { required: true, content: { 'application/json': { schema: reference('schemas', componentName(operation.body, operationId)) } } } }),
      responses: {
        [operation.status]: success,
        ...(operation.noContent && { 204: { description: operation.noContent, headers: REQUEST_ID_HEADER } }),
        ...(operation.ifNoneMatch && { 304: { description: 'Nothing changed after the ETag in If-None-Match. The response has no body.' } }),
        ...Object.fromEntries(statusesOf(operation, security.length === 0).map(status => [status, reference('responses', API_ERROR_RESPONSES[status].name)])),
      },
      security: security.map(name => ({ [name]: [] })),
    }
  }
  for (const [operationId, operation] of Object.entries(options.operations)) {
    const path = options.pathPrefix + operation.path.replace(/:([A-Za-z]+)/g, '{$1}')
    paths[path] = { ...paths[path], [operation.method]: describe(operationId, operation) }
  }

  const operations = Object.values(options.operations)
  const usedStatuses = new Set(operations.flatMap(operation => statusesOf(operation, operation.security?.length === 0)))
  const problem = { [PROBLEM_CONTENT_TYPE]: { schema: reference('schemas', 'Problem') } }
  const headerParameters = { ...REQUEST_HEADERS, ...options.headerParameters }
  const usedHeaders = new Set([
    ...operations.flatMap(requestHeadersOf),
    ...Object.keys(options.headerParameters ?? {}),
  ])
  return {
    openapi: '3.1.1',
    info: options.info,
    servers: options.servers,
    tags: options.tags,
    paths,
    components: {
      securitySchemes: options.securitySchemes,
      parameters: Object.fromEntries([
        ...Object.entries(options.pathParameters).map(([name, schema]) => [pascalCase(name), {
          name, in: 'path', required: true, ...(schema.description && { description: schema.description }), schema: parameterSchema(schema),
        }]),
        ...Object.entries(options.queryParameters).map(([name, schema]) => {
          const parameterName = name.charAt(0).toLowerCase() + name.slice(1)
          return [name, queryParameter(parameterName, schema)]
        }),
        ...Object.entries(headerParameters).filter(([name]) => usedHeaders.has(name)).map(([name, header]) => [name, { in: 'header', ...header }]),
      ]),
      headers: RESPONSE_HEADERS,
      responses: Object.fromEntries([...usedStatuses].sort((a, b) => a - b).map(status => [API_ERROR_RESPONSES[status].name, {
        description: API_ERROR_RESPONSES[status].description,
        headers: { ...REQUEST_ID_HEADER, ...((status === 429 || status === 503) && { 'Retry-After': reference('headers', 'RetryAfter') }) },
        content: problem,
      }])),
      schemas: Object.fromEntries(Object.entries(schemas).sort(([a], [b]) => a.localeCompare(b)).map(([name, { $schema: _dialect, $id: _id, ...schema }]) => [name, schema])),
    },
  }
}
export type OpenApiDocument = ReturnType<typeof apiOpenApiDocument>
