import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { TextGenerator } from '../../execution/agents/text-generator'
import { actingPreferences } from '../../execution/person-settings'
import type { SessionRuntime } from '../../execution/session-runtime'
import { productionLogFilePath } from '../../logger'
import { distinctValuesSql } from '../../data/insights/distinct-values'
import { metricsSchema } from '../../data/insights/field-registry'
import { compileNlToSql, nlCompileSystemPrompt } from '../../data/insights/nl-compile'
import { compileQuerySpec } from '../../data/insights/query-compiler'
import { SPAN_SERVICES } from '../../data/insights/registries'
import { sessionSummary, turnTrace } from '../../data/insights/rollups'
import {
  deleteSavedMetricsQuery,
  listSavedMetricsQueries,
  saveMetricsQuery,
} from '../../data/insights/saved-queries'
import { runCompiledSql, runGuardedSql, validateMetricsSql } from '../../data/insights/sql-guard'
import { solusDir } from '../../platform/paths'
import type { InsightPull } from '../../sync/insight-pull'
import { createLogger } from '../../logger'
import { clearTurnFlag, listTurnFlags, setTurnFlag } from '../../data/insights/turn-flags'
import { turnPage, turnListingSummary } from '../../data/insights/turn-page'
import { isTraceVisible, visibleInsights } from '../../data/insights/visibility'
import type { SolusServer } from '../server'
import { RpcAccessError } from '../../admission/access-policy'
import { ownerKeyOf, type Actor } from '../../admission/actor'

const NL_TIMEOUT_MS = 60_000
const log = createLogger('main', 'observability-handlers')

function createdBy(actor: Actor): string {
  const key = ownerKeyOf(actor)
  if (key === null) throw new Error("The host's own work has no saved queries or turn flags.")
  return key
}

export function registerObservabilityHandlers(server: SolusServer, deps: {
  sessionRuntime: SessionRuntime
  insightPull: () => InsightPull | null
}): void {
  const textGenerator = new TextGenerator(deps.sessionRuntime)

  server.register('metricsQuery', (args, ctx) => {
    const [spec] = args
    const compiled = compileQuerySpec(spec, visibleInsights(ctx.actor))
    return runCompiledSql(compiled.sql, compiled.params, compiled.sourceView)
  })

  server.register('metricsRunSql', (args) => {
    const [sql] = args
    if (!sql.trim()) throw new Error('metricsRunSql requires SQL text')
    return runGuardedSql(sql)
  })

  server.register('metricsTurnPage', (args, ctx) => {
    const [request] = args
    void deps.insightPull()?.request()
    return turnPage(request, visibleInsights(ctx.actor))
  })

  server.register('metricsTurnListingSummary', (args, ctx) => {
    const [filter] = args
    const pull = deps.insightPull()
    void pull?.request()
    return { ...turnListingSummary(filter, visibleInsights(ctx.actor)), pull: pull?.state() ?? null }
  })

  server.register('metricsValidateSql', (args) => {
    const [sql] = args
    return validateMetricsSql(sql)
  })

  server.register('metricsCompileNl', async (args, handlerCtx) => {
    const [ctx, question] = args
    if (!question.trim()) {
      throw new Error('metricsCompileNl requires a question')
    }
    const cwd = ctx.session.workingDirectory && ctx.session.workingDirectory !== '~'
      ? ctx.session.workingDirectory
      : solusDir()
    const provider = ctx.session.provider ?? ctx.statusBar.activeAgent
    const seat = await deps.sessionRuntime.seatForTurn(handlerCtx.actor, provider) ?? undefined
    return compileNlToSql(question, {
      generate: (prompt) => textGenerator.generate({
        organizationId: ctx.session.organizationId ?? LOCAL_ORGANIZATION_ID,
        provider,
        model: ctx.statusBar.model,
        seat,
        cwd,
        prompt,
        systemPrompt: nlCompileSystemPrompt(),
        executionPreferences: actingPreferences(ctx.session.organizationId),
        service: SPAN_SERVICES.insights,
        disableReasoning: true,
        unattended: true,
        maxTurns: 1,
        timeoutMs: NL_TIMEOUT_MS,
      }),
      validate: validateMetricsSql,
    })
  })

  server.register('metricsSchema', () => metricsSchema())

  server.register('metricsDistinctValues', (args, ctx) => {
    const [columnName] = args
    const query = distinctValuesSql(columnName, visibleInsights(ctx.actor))
    if (!query) throw new Error(`metricsDistinctValues does not serve column: ${columnName}`)
    return runCompiledSql(query.sql, query.params).rows.map((row) => row[0])
  })

  server.register('metricsListSavedQueries', (_args, ctx) => listSavedMetricsQueries(createdBy(ctx.actor)))

  server.register('metricsSaveQuery', (args, ctx) => {
    const [query] = args
    return saveMetricsQuery(createdBy(ctx.actor), query)
  })

  server.register('metricsDeleteQuery', (args, ctx) => {
    const [id] = args
    if (!id.trim()) throw new Error('metricsDeleteQuery requires an id')
    return deleteSavedMetricsQuery(createdBy(ctx.actor), id)
  })

  server.register('metricsSessionSummary', (args) => {
    const [sessionId] = args
    if (!sessionId.trim()) {
      throw new Error('metricsSessionSummary requires a session id')
    }
    return sessionSummary(sessionId)
  })

  server.register('metricsTurnTrace', async (args, ctx) => {
    const [traceId] = args
    if (!traceId.trim()) {
      throw new Error('metricsTurnTrace requires a trace id')
    }
    const visible = visibleInsights(ctx.actor)
    if (!isTraceVisible(traceId, visible)) throw new RpcAccessError('metricsTurnTrace', ctx.principal.kind, 'This turn is not yours to open.')
    try {
      await deps.insightPull()?.fetchTree(traceId)
    } catch (error) {
      log.warn('insight_tree_pull_failed', { traceId, error: error instanceof Error ? error.message : String(error) })
    }
    return turnTrace(traceId, visible)
  })

  server.register('metricsListTurnFlags', (_args, ctx) => listTurnFlags(createdBy(ctx.actor)))

  server.register('metricsSetTurnFlag', (args, ctx) => {
    const [flag] = args
    return setTurnFlag(createdBy(ctx.actor), flag)
  })

  server.register('metricsClearTurnFlag', (args, ctx) => {
    const [traceId] = args
    if (!traceId.trim()) throw new Error('metricsClearTurnFlag requires a trace id')
    return clearTurnFlag(createdBy(ctx.actor), traceId)
  })

  server.register('logFilePath', () => productionLogFilePath())
}
