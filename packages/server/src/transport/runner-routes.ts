import type { Context, Env, Hono } from 'hono'
import type { TokenVerdict } from '../admission/access-tokens'
import { runnerPrincipalFor, type Principal } from '../admission/principal'
import { createLogger } from '../logger'
import { personMirrorScope } from '../data/sessions/mirror-scope'
import { RUNNER_DELIVER_PATH, RUNNER_REQUEST_INVALID, runnerDeliverRequestSchema, type RunnerDeliverRefusal, type RunnerDeliverRequest, type RunnerDeliverResponse } from '@solus/contracts/runner-delivery'

const log = createLogger('main', 'runner-routes')

type RunnerPrincipal = Extract<Principal, { kind: 'runner' }>

export interface RunnerDeliveryIntake {
  deliver: (runner: RunnerPrincipal, request: RunnerDeliverRequest) => Promise<RunnerDeliverResponse>
}

export function registerRunnerRoutes<E extends Env>(app: Hono<E>, opts: {
  isApiMode?: boolean
  runner?: RunnerDeliveryIntake
  verifyAccessToken?: (token: string) => Promise<TokenVerdict>
}): void {
  const { runner, verifyAccessToken } = opts
  if (!opts.isApiMode || !runner) return

  const admitRunner = async (c: Context<E>): Promise<RunnerPrincipal | null> => {
    const header = c.req.header('authorization') ?? ''
    const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : ''
    if (!bearer || !verifyAccessToken) return null
    const verdict = await verifyAccessToken(bearer)
    if (!verdict.ok) {
      log.info('runner_token_rejected', { reason: verdict.reason })
      return null
    }
    const { claims } = verdict
    if (!claims.act?.host_id) {
      log.info('runner_token_rejected', { reason: !claims.act ? 'not-delegated' : 'no-acting-host' })
      return null
    }
    const runner = { hostId: claims.act.host_id, ownerUserId: claims.sub, expiresAt: claims.exp * 1000 }
    if (claims.access === 'org-member') return runnerPrincipalFor({ ...runner, organizationId: claims.organizationId })
    if (claims.access === 'owner' && (!claims.hostKind || claims.hostKind === 'personal')) return runnerPrincipalFor({ ...runner, organizationId: personMirrorScope(claims.sub) })
    log.info('runner_token_rejected', { reason: 'no-delivery-scope' })
    return null
  }

  app.post(RUNNER_DELIVER_PATH, async (c) => {
    const principal = await admitRunner(c)
    if (!principal) return c.json({ error: 'Unauthorized' } satisfies RunnerDeliverRefusal, 401)
    const parsed = runnerDeliverRequestSchema.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return c.json({ error: RUNNER_REQUEST_INVALID } satisfies RunnerDeliverRefusal, 400)
    if (parsed.data.hostId !== principal.hostId) return c.json({ error: 'forbidden' } satisfies RunnerDeliverRefusal, 403)
    return c.json(await runner.deliver(principal, parsed.data))
  })
}
