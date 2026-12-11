import { z } from 'zod'
import type { ApiOperation } from '@solus/contracts/openapi-document'
import { parseProblem, type ProblemFieldError } from '@solus/contracts/problem'
import type { HttpClient } from '../http-request'
import { randomId } from '../random-id'

type SuccessStatus = '200' | '201' | '202' | '204'
type AnswerAt<Responses, Status> = Status extends '204' ? void : Status extends keyof Responses ? Responses[Status] : never
export type AnswerOf<Responses> = AnswerAt<Responses, keyof Responses & SuccessStatus>

export type ApiFailure =
  | { kind: 'problem'; status: number; code: string; detail: string | null; retryAfter: number | null; errors: ProblemFieldError[] }
  | { kind: 'invalid-response'; detail: string }
  | { kind: 'signed-out' }
  | { kind: 'unreachable'; error: Error }

export type ApiResult<T> = { kind: 'ok'; value: T; etag: string | null } | ApiFailure

type HeadersOf<Data extends { headers?: object }> = [NonNullable<Data['headers']>] extends [never] ? {} : NonNullable<Data['headers']>
type VersionOption<Headers> = 'If-Match' extends keyof Headers
  ? Headers extends { 'If-Match': string } ? { version: string } : { version?: string }
  : { version?: never }
type KnownVersionOption<Headers> = 'If-None-Match' extends keyof Headers ? { knownVersion?: string } : { knownVersion?: never }

export interface EntityTag { value?: string }

interface BindingOptions<Client> {
  idempotencyKey?: string
  signal?: AbortSignal
  timeoutMs?: number
  entityTag?: EntityTag
  throwOnError?: never
  client?: Client
}

export type CallOptions<Data extends { headers?: object }, Client> =
  Omit<Data, 'headers'> & VersionOption<HeadersOf<Data>> & KnownVersionOption<HeadersOf<Data>> & BindingOptions<Client>

type QueryValue = string | number | boolean | readonly string[] | undefined

export interface ApiCall {
  method: string
  url: string
  path?: object
  query?: object
  body?: unknown
  version?: string
  knownVersion?: string
  idempotencyKey?: string
  signal?: AbortSignal
  timeoutMs?: number
  entityTag?: EntityTag
  throwOnError: boolean
  security?: readonly object[]
  contentType?: object
  styles?: object
}

export interface ClientConfig {
  http?: HttpClient
  operations?: () => Promise<Readonly<Record<string, ApiOperation>>>
}

export class ApiRequestError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryAfter?: number) {
    super(message)
    this.name = 'ApiRequestError'
  }
}

export function failureError(failure: ApiFailure): Error {
  switch (failure.kind) {
    case 'problem': return new ApiRequestError(failure.status, failure.code, failure.detail ?? `The request failed with status ${failure.status}.`, failure.retryAfter ?? undefined)
    case 'invalid-response': return new ApiRequestError(502, 'invalid_response', failure.detail)
    case 'signed-out': return new ApiRequestError(401, 'unauthenticated', 'Sign in or pair with this host.')
    case 'unreachable': return failure.error
  }
}

export function valueOf<T>(result: ApiResult<T>): T {
  if (result.kind === 'ok') return result.value
  throw failureError(result)
}

export async function* pages<Page extends { nextCursor: string | null }>(read: (cursor: string | undefined) => Promise<Page>): AsyncGenerator<Page> {
  let cursor: string | undefined
  do {
    const page = await read(cursor)
    yield page
    cursor = page.nextCursor ?? undefined
  } while (cursor)
}

const quoted = (version: string) => `"${version}"`

function pathOf(call: ApiCall): string {
  const values = new Map<string, QueryValue>(Object.entries(call.path ?? {}))
  const path = call.url.replace(/\{([^}]+)\}/g, (_match, name: string) => encodeURIComponent(String(values.get(name) ?? '')))
  const query = new URLSearchParams()
  for (const [name, value] of Object.entries<QueryValue>({ ...call.query })) if (value !== undefined) query.set(name, String(value))
  const search = query.toString()
  return search ? `${path}?${search}` : path
}

export function invalidResponse(call: ApiCall, reason: string): ApiFailure {
  return { kind: 'invalid-response', detail: `The answer of ${call.method} ${call.url} is not valid: ${reason}` }
}

function problemFailure({ status, headers }: Response, body: string): ApiFailure {
  const problem = parseProblem(body)
  const retryAfter = Number(headers.get('Retry-After'))
  return {
    kind: 'problem', status, code: problem?.code ?? `http_${status}`, detail: problem?.detail ?? null,
    retryAfter: retryAfter > 0 ? retryAfter : null, errors: problem?.errors ?? [],
  }
}

type ServedOperation<Answer> = ApiOperation & { answer: z.ZodType<Answer> }

function answerOf<Answer>(call: ApiCall, { answer, responseType, response }: ServedOperation<Answer>, { headers }: Response, body: string): ApiResult<Answer> {
  const hasBody = Boolean(response || responseType)
  if (hasBody && !body) return invalidResponse(call, 'it has no body')
  let json
  try { json = hasBody ? JSON.parse(body) : undefined } catch { return invalidResponse(call, 'it is not JSON') }
  const read = answer.safeParse(json)
  if (!read.success) return invalidResponse(call, read.error.issues.map(({ path, message }) => `${path.join('.')} ${message}`).join('; '))
  return { kind: 'ok', value: read.data, etag: /^(?:W\/)?"(.+)"$/.exec(headers.get('ETag') ?? '')?.[1] ?? null }
}

export function callsOf({ http, operations }: ClientConfig) {
  if (!http || !operations) throw new Error('An API client needs a request client and its operations.')

  const send = async <Answer>(call: ApiCall): Promise<ApiResult<Answer> | { kind: 'not-modified' }> => {
    const route = call.url.replace(/^\/v1/, '').replace(/\{([^}]+)\}/g, ':$1')
    const served = Object.values(await operations()).map((operation) => ({ ...operation, answer: operation.response ?? (operation.responseType ? z.unknown() : z.void()) }))
    const operation = served.find((candidate): candidate is ServedOperation<Answer> => candidate.path === route && candidate.method.toUpperCase() === call.method)
    if (!operation) return invalidResponse(call, 'the contract has no such operation')
    const headers = new Headers()
    if (call.version !== undefined) headers.set('If-Match', quoted(call.version))
    if (call.knownVersion !== undefined) headers.set('If-None-Match', quoted(call.knownVersion))
    if (operation.idempotencyKey === 'required') headers.set('Idempotency-Key', call.idempotencyKey ?? randomId())

    const sent = await http.request(pathOf(call), { method: call.method, body: call.body, headers, signal: call.signal, timeoutMs: call.timeoutMs })
    if (sent.kind !== 'response') return sent
    if (sent.response.status === 304) return { kind: 'not-modified' }
    const body = await sent.response.text()
    return sent.response.ok ? answerOf(call, operation, sent.response, body) : problemFailure(sent.response, body)
  }

  return <Answer>(call: ApiCall) => send<Answer>(call).catch((error): ApiFailure => ({ kind: 'unreachable', error: error instanceof Error ? error : new Error(String(error)) }))
}
