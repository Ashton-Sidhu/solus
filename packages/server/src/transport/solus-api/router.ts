import { actorFor, ownerKeyOf } from '../../admission/actor'
import { withActorScope } from '../../execution/seats/acting-identity'
import { createLogger } from '../../logger'
import { createHash, randomUUID } from 'node:crypto'
import { Hono, type Context } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import type { ContentfulStatusCode } from 'hono/utils/http-status'
import { z } from 'zod'
import { solusApiOperations, workspaceIdSchema, workspaceLinkIdSchema, workspaceVersionSchema } from '@solus/contracts/solus-api'
import type { ApiOperation } from '@solus/contracts/openapi-document'
import { PROBLEM_CONTENT_TYPE, problemFieldErrors, problemOf, type Problem } from '@solus/contracts/problem'
import { SolusApiError } from '../../admission/workspace-error'
import { SOLUS_API_ORGANIZATION_HEADER, solusApiRequestHeaders, solusApiRequestSchema, solusApiResponseOf, type SolusApiRequest, type SolusApiResponse } from '@solus/contracts/solus-api/request'
import type { Principal } from '../../admission/principal'
import type { WorkspaceAdmission, WorkspaceRequestContext } from '../../admission/workspace-credentials'
import type { WorkspaceOperations } from '../../data/workspace/operations'
import type { PersonRuns } from '../../execution/service-runs/person-runs'
import { RUN_REQUEST_BYTES_MAX, runIdSchema } from '@solus/contracts/service-runs'
import { WorkspaceRequestBudgets } from './limits'

const log = createLogger('server', 'solus-api')

interface ApiEnvironment { Bindings: { socketPrincipal?: Principal }; Variables: { authority: WorkspaceRequestContext; requestId: string } }
export type SolusApiRouter = Hono<ApiEnvironment>
type ApiContext = Context<ApiEnvironment>
interface SolusApiRouterOptions {
  admission: WorkspaceAdmission
  operations: WorkspaceOperations
  runs?: PersonRuns
  openApi: () => string
}

type RoutedOperation<Query, Body> = Omit<ApiOperation, 'query' | 'body'> & { query: z.ZodType<Query>; body: z.ZodType<Body> }
interface ApiCall<Query, Body> {
  c: ApiContext
  authority: WorkspaceRequestContext
  query: Query
  body: () => Body
}
interface ApiAnswer { body?: object; entityTag?: string; id?: string }

const WORK_BODY_BYTES = 16 * 1024 * 1024
const BODY_BYTES = 16 * 1024
const NO_INPUT = { query: z.strictObject({}), body: z.undefined() }
const turnIndexSchema = z.string().regex(/^\d{1,15}$/, 'The turn index must be a number.').transform(Number)
const insightIdSchema = z.string().min(1).max(1024)
const idempotencyKeySchema = z.string().min(16).max(128)

function bearer(c: ApiContext): string {
  const header = c.req.header('Authorization') ?? ''
  return header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
}

function queryOf<Query>(c: ApiContext, schema: z.ZodType<Query>): Query {
  if (Object.values(c.req.queries()).some(items => items.length !== 1)) throw new SolusApiError(400, 'invalid_request', 'Send each query parameter one time.')
  return schema.parse(c.req.query())
}

function version(c: ApiContext): string {
  const value = c.req.header('If-Match')
  if (!value) throw new SolusApiError(428, 'version_required', 'Send the version of the record in If-Match.')
  if (!/^"[^"\r\n]+"$/.test(value)) throw new SolusApiError(400, 'invalid_request', 'If-Match must have one version in double quotation marks.')
  return workspaceVersionSchema.parse(value.slice(1, -1))
}

function idempotencyKey(c: ApiContext): string {
  const key = idempotencyKeySchema.safeParse(c.req.header('Idempotency-Key'))
  if (!key.success) throw new SolusApiError(400, 'invalid_request', 'Send an Idempotency-Key header of 16 to 128 characters.')
  return key.data
}

function pathValue<T>(c: ApiContext, name: string, schema: z.ZodType<T>): T {
  const value = schema.safeParse(c.req.param(name))
  if (value.success) return value.data
  throw new z.ZodRealError(value.error.issues.map(issue => ({ ...issue, path: [name, ...issue.path] })))
}

function id(c: ApiContext, name: 'workId' | 'sessionId' | 'notificationId'): string { return pathValue(c, name, workspaceIdSchema) }

async function bodyReader<Body>(c: ApiContext, schema: z.ZodType<Body>): Promise<() => Body> {
  const nothing = schema.safeParse(undefined)
  if (nothing.success) return () => nothing.data
  if (!c.req.header('Content-Type')?.toLowerCase().startsWith('application/json')) throw new SolusApiError(400, 'invalid_request', 'Content-Type must be application/json.')
  const sent = await c.req.json().catch(() => { throw new SolusApiError(400, 'invalid_request', 'The body is not valid JSON.') })
  return () => schema.parse(sent)
}

export function createSolusApiRouter(options: SolusApiRouterOptions): SolusApiRouter {
  const app = new Hono<ApiEnvironment>()
  const { operations } = options
  const budgets = new WorkspaceRequestBudgets()

  const problem = (c: ApiContext, facts: Omit<Problem, 'type' | 'title' | 'requestId' | 'status'> & { status: ContentfulStatusCode }) =>
    c.body(JSON.stringify(problemOf({ ...facts, requestId: c.get('requestId') })), facts.status, { 'Content-Type': PROBLEM_CONTENT_TYPE })

  app.use('*', async (c, next) => {
    c.set('requestId', randomUUID())
    c.header('X-Request-Id', c.get('requestId'))
    c.header('Cache-Control', 'no-store')
    await next()
  })
  app.onError((error, c) => {
    if (error instanceof z.ZodError) return problem(c, { status: 400, code: 'invalid_request', detail: 'The request is not valid.', errors: problemFieldErrors(error.issues) })
    if (error instanceof SolusApiError) {
      if (error.retryAfter) c.header('Retry-After', String(error.retryAfter))
      return problem(c, { status: error.status, code: error.code, detail: error.message })
    }
    log.error('workspace_request_failed', { requestId: c.get('requestId'), error: error instanceof Error ? error.message : String(error) })
    return problem(c, { status: 500, code: 'internal_error', detail: 'The request could not be completed.' })
  })
  app.notFound(c => problem(c, { status: 404, code: 'not_found', detail: 'Resource not found.' }))

  app.get(solusApiOperations.getOpenApiDocument.path, c => c.body(options.openApi(), 200, { 'Content-Type': 'application/json' }))

  app.use('*', async (c, next) => {
    const socketPrincipal = c.env?.socketPrincipal
    const authority = socketPrincipal
      ? await options.admission.socket(socketPrincipal)
      : await options.admission.bearer(bearer(c), c.req.header(SOLUS_API_ORGANIZATION_HEADER) || undefined)
    if (!authority) throw new SolusApiError(401, 'unauthenticated', 'A valid API credential is required.')
    c.set('authority', authority)
    const actor = actorFor(authority.principal)
    const release = budgets.enter(ownerKeyOf(actor) ?? 'unowned')
    try { await withActorScope(actor, next) } finally { release() }
  })

  const route = <Query, Body>(operation: RoutedOperation<Query, Body>, answer: (call: ApiCall<Query, Body>) => Promise<ApiAnswer>, maxBytes = BODY_BYTES) => {
    const limit = bodyLimit({ maxSize: maxBytes, onError: () => { throw new SolusApiError(413, 'payload_too_large', 'The request body is too large.') } })
    app.on(operation.method, operation.path, limit, async c => {
      const query = queryOf(c, operation.query)
      const result = await answer({ c, authority: c.get('authority'), query, body: await bodyReader(c, operation.body) })
      if (result.entityTag !== undefined) {
        const entityTag = JSON.stringify(result.entityTag)
        c.header('ETag', entityTag)
        if (operation.ifNoneMatch && c.req.header('If-None-Match') === entityTag) return c.body(null, 304)
      }
      if (operation.location && result.id) c.header('Location', `/v1${operation.path}/${encodeURIComponent(result.id)}`)
      return result.body && operation.status !== 204 ? c.json(result.body, operation.status) : c.body(null, 204)
    })
  }

  route({ ...NO_INPUT, ...solusApiOperations.listWorks }, async ({ authority, query }) => ({ body: await operations.listWorks(authority, query) }))
  route({ ...NO_INPUT, ...solusApiOperations.searchWorks }, async ({ authority, query }) => ({ body: await operations.searchWorks(authority, query) }))
  route({ ...NO_INPUT, ...solusApiOperations.createWork }, async ({ c, authority, body }) => {
    const key = idempotencyKey(c)
    const work = await operations.createWork(authority, body(), key)
    return { body: work, entityTag: work.version, id: work.id }
  }, WORK_BODY_BYTES)
  route({ ...NO_INPUT, ...solusApiOperations.getWork }, async ({ c, authority }) => {
    const workId = id(c, 'workId')
    const known = c.req.header('If-None-Match')
    if (known) {
      const current = await operations.getWorkVersion(authority, workId)
      if (known === JSON.stringify(current)) return { entityTag: current }
    }
    const work = await operations.getWork(authority, workId)
    return { body: work, entityTag: work.version }
  })
  route({ ...NO_INPUT, ...solusApiOperations.updateWork }, async ({ c, authority, body }) => {
    const [workId, current] = [id(c, 'workId'), version(c)]
    const work = await operations.updateWork(authority, workId, body(), current)
    return { body: work, entityTag: work.version }
  }, WORK_BODY_BYTES)
  route({ ...NO_INPUT, ...solusApiOperations.deleteWork }, async ({ c, authority }) => {
    await operations.deleteWork(authority, id(c, 'workId'), version(c))
    return {}
  })
  route({ ...NO_INPUT, ...solusApiOperations.requestWorkReview }, async ({ c, authority, body }) => {
    const [workId, key] = [id(c, 'workId'), idempotencyKey(c)]
    return { body: await operations.requestWorkReview(authority, workId, body(), key) }
  })

  route({ ...NO_INPUT, ...solusApiOperations.listSessions }, async ({ authority, query }) => {
    const page = await operations.listSessions(authority, query)
    return { body: page, entityTag: createHash('sha256').update(JSON.stringify(page)).digest('hex') }
  })
  route({ ...NO_INPUT, ...solusApiOperations.searchSessions }, async ({ authority, query }) => ({ body: await operations.searchSessions(authority, query) }))
  route({ ...NO_INPUT, ...solusApiOperations.getSession }, async ({ c, authority, query }) => ({ body: await operations.getSession(authority, id(c, 'sessionId'), query) }))
  route({ ...NO_INPUT, ...solusApiOperations.changeSessionList }, async ({ authority, body }) => ({
    body: await operations.changeSessionList(authority, body()),
  }), 256 * 1024)
  route({ ...NO_INPUT, ...solusApiOperations.updateSession }, async ({ c, authority, body }) => ({ body: await operations.updateSession(authority, id(c, 'sessionId'), body()) }))
  route({ ...NO_INPUT, ...solusApiOperations.listSessionMessages }, async ({ c, authority, query }) => ({ body: await operations.listSessionMessages(authority, id(c, 'sessionId'), query) }))
  route({ ...NO_INPUT, ...solusApiOperations.getSessionTurnDiff }, async ({ c, authority }) => ({
    body: await operations.getSessionTurnDiff(authority, id(c, 'sessionId'), pathValue(c, 'turnIndex', turnIndexSchema)),
  }))

  route({ ...NO_INPUT, ...solusApiOperations.listSessionLinks }, async ({ c, authority, query }) => ({ body: await operations.listSessionLinks(authority, id(c, 'sessionId'), query) }))
  route({ ...NO_INPUT, ...solusApiOperations.createLink }, async ({ authority, body }) => {
    const link = await operations.createLink(authority, body())
    return { body: link, id: link.id }
  })
  route({ ...NO_INPUT, ...solusApiOperations.deleteLink }, async ({ c, authority }) => {
    await operations.deleteLink(authority, pathValue(c, 'linkId', workspaceLinkIdSchema))
    return {}
  })

  route({ ...NO_INPUT, ...solusApiOperations.admitSession }, async ({ c, authority, body }) => ({ body: await operations.admitSession(authority, id(c, 'sessionId'), body()) }))
  route({ ...NO_INPUT, ...solusApiOperations.admitSessionTurn }, async ({ c, authority, query }) => {
    await operations.admitSessionTurn(authority, id(c, 'sessionId'), query)
    return {}
  })

  route({ ...NO_INPUT, ...solusApiOperations.listMyNotifications }, async ({ authority, query }) => ({ body: await operations.listMyNotifications(authority, query) }))
  route({ ...NO_INPUT, ...solusApiOperations.countMyNotifications }, async ({ authority }) => ({ body: await operations.countMyNotifications(authority) }))
  route({ ...NO_INPUT, ...solusApiOperations.getMyNotification }, async ({ c, authority }) => ({ body: await operations.getMyNotification(authority, id(c, 'notificationId')) }))
  route({ ...NO_INPUT, ...solusApiOperations.updateMyNotification }, async ({ c, authority, body }) => ({ body: await operations.updateMyNotification(authority, id(c, 'notificationId'), body()) }))
  route({ ...NO_INPUT, ...solusApiOperations.runMyNotificationAction }, async ({ c, authority, body }) => ({ body: await operations.runMyNotificationAction(authority, id(c, 'notificationId'), body()) }))

  route({ ...NO_INPUT, ...solusApiOperations.listInsights }, async ({ authority, query }) => ({ body: await operations.listInsights(authority, query) }))
  route({ ...NO_INPUT, ...solusApiOperations.getInsight }, async ({ c, authority }) => ({ body: await operations.getInsight(authority, pathValue(c, 'insightId', insightIdSchema)) }))

  const { runs } = options
  if (runs) {
    route({ ...NO_INPUT, ...solusApiOperations.startRun }, async ({ c, authority, body }) => {
      const run = await runs.start(authority, idempotencyKey(c), body())
      return { body: run, id: run.id }
    }, RUN_REQUEST_BYTES_MAX)
    route({ ...NO_INPUT, ...solusApiOperations.listRuns }, async ({ authority, query }) => ({ body: runs.list(authority, query) }))
    route({ ...NO_INPUT, ...solusApiOperations.getRun }, async ({ c, authority }) => ({ body: runs.get(authority, pathValue(c, 'runId', runIdSchema)) }))
    route({ ...NO_INPUT, ...solusApiOperations.cancelRun }, async ({ c, authority }) => ({ body: runs.cancel(authority, pathValue(c, 'runId', runIdSchema)) }))
  }
  return app
}

export async function answerSocketRequest(router: SolusApiRouter, input: SolusApiRequest, socketPrincipal: Principal): Promise<SolusApiResponse> {
  const request = solusApiRequestSchema.parse(input)
  const http = new Request(new URL(request.path, 'http://solus.socket'), { method: request.method, headers: solusApiRequestHeaders(request), body: request.body })
  return solusApiResponseOf(await router.fetch(http, { socketPrincipal }))
}
