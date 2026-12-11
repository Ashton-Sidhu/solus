import { APP_SERVICE_PATHS, appServiceModelsSchema, appServiceSignalsSchema, appServiceToolSchema, type AppServiceAnswer } from '@solus/contracts/app-deployments'
import { ANY_ORGANIZATION } from '../../admission/principal'
import { loadApp, loadVersion } from '../../data/apps/app-store'
import { createLogger } from '../../logger'
import type { AppSignals } from '../app-signals'
import type { StoredValue } from '../app-storage'
import type { AppModelCallsPart, Apps } from '../apps'
import type { AppDeployments } from './app-deployments'

const log = createLogger('apps', 'app-service-api.ts')


export interface AppServiceRequest {
  path: string
  authorization: string | undefined
  body: StoredValue
}

export interface AppServiceResponse {
  status: 200 | 400 | 401 | 404
  body: AppServiceAnswer
}

const refused = (status: 200 | 400 | 401 | 404, error: string): AppServiceResponse => ({ status, body: { ok: false, error } })

export interface AppServiceDeps {
  deployments: Pick<AppDeployments, 'publishedOfKey'>
  apps: Pick<Apps, 'hostRequest'>
  signals: Pick<AppSignals, 'emitted'>
  modelCalls?: AppModelCallsPart
}

export class AppServiceApi {
  constructor(private readonly deps: AppServiceDeps) {}

  async answer(request: AppServiceRequest): Promise<AppServiceResponse> {
    const key = /^Bearer (\S+)$/.exec(request.authorization ?? '')?.[1]
    const published = key ? await this.deps.deployments.publishedOfKey(key) : null
    if (!published) return refused(401, 'This key is not the key of a deployment of this Solus.')
    const app = await loadApp(ANY_ORGANIZATION, published.appId)
    const version = app ? await loadVersion(app.id, published.version) : null
    if (!app || !version) return refused(404, 'This app has no such version in Solus.')
    try {
      if (request.path === APP_SERVICE_PATHS.tool) {
        const tool = appServiceToolSchema.safeParse(request.body)
        if (!tool.success) return refused(400, 'The tool call is not valid.')
        if (!version.descriptor.appIntegrations.includes(tool.data.slug)) {
          return refused(200, `A published app uses only its app connections. Name ${tool.data.slug} in \`appIntegrations\` in the app declaration, and publish again.`)
        }
        return { status: 200, body: { ok: true, value: await this.deps.apps.hostRequest(app, version, 'tool', tool.data, { kind: 'ui' }, null) } }
      }
      if (request.path === APP_SERVICE_PATHS.signals) {
        const emitted = appServiceSignalsSchema.safeParse(request.body)
        if (!emitted.success) return refused(400, 'The signals are not valid.')
        await this.deps.signals.emitted(app, version.descriptor, emitted.data.signals, { ...emitted.data.source, isPublished: true })
        return { status: 200, body: { ok: true, value: null } }
      }
      if (request.path === APP_SERVICE_PATHS.models) {
        const asked = appServiceModelsSchema.safeParse(request.body)
        if (!asked.success) return refused(400, 'The model call is not valid.')
        if (!this.deps.modelCalls) return refused(200, 'The Solus of this app runs no model.')
        const value = asked.data.from === 'ui'
          ? await this.deps.modelCalls.uiCall(app, asked.data.operation, asked.data.input)
          : await this.deps.modelCalls.hostRequest(app, version.descriptor, asked.data.config, asked.data.method, asked.data.input, asked.data.caller)
        return { status: 200, body: { ok: true, value } }
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      log.info('app_service_call_failed', { appId: app.id, path: request.path, error: reason })
      return refused(200, reason)
    }
    return refused(404, 'The service API has no such call.')
  }
}
