import type {
  AppContainerAddress,
  AppContainerLogsRequest,
  AppContainerManageAnswer,
  AppContainerManageRequest,
  AppContainerRequest,
  AppContainerRunRequest,
  AppContainerState,
} from '@solus/contracts/app-deployments'
import { APP_MANAGEMENT_SIGNATURE_HEADER } from '@solus/contracts/app-deployments'
import { isHostOwner, type Principal } from '../../admission/principal'
import { createLogger } from '../../logger'
import type { AppPlatform, ManagementFetch } from './app-platform'

const log = createLogger('apps', 'hosted-app-containers.ts')

const MANAGE_TIMEOUT_MS = 3 * 60_000

export type HostedContainerPlatform = Pick<AppPlatform, 'readiness' | 'run' | 'status' | 'logs' | 'remove'> & {
  origin(appId: string): Promise<string | null>
}

export class HostedAppContainers {
  constructor(private readonly platform: HostedContainerPlatform, private readonly fetchImpl: ManagementFetch = fetch) {}

  private assertOwner(principal: Principal): void {
    if (principal.kind !== 'system' && !isHostOwner(principal)) throw new Error('Only the owner of this host can run the container of an app on it.')
  }

  async run(principal: Principal, request: AppContainerRunRequest): Promise<AppContainerAddress> {
    this.assertOwner(principal)
    const readiness = await this.platform.readiness(request)
    if (!readiness.ready) throw new Error(readiness.problem)
    const endpoint = await this.platform.run(request)
    log.info('hosted_app_container_started', { appId: request.appId, tailscale: request.tailscaleAddress })
    return { address: endpoint.address }
  }

  async status(principal: Principal, request: AppContainerRequest): Promise<AppContainerState> {
    this.assertOwner(principal)
    return this.platform.status(request.appId)
  }

  async logs(principal: Principal, request: AppContainerLogsRequest): Promise<string> {
    this.assertOwner(principal)
    return this.platform.logs(request.appId, request.lines)
  }

  async remove(principal: Principal, request: AppContainerRequest): Promise<void> {
    this.assertOwner(principal)
    await this.platform.remove(request.appId)
    log.info('hosted_app_container_removed', { appId: request.appId })
  }

  async manage(principal: Principal, request: AppContainerManageRequest): Promise<AppContainerManageAnswer> {
    this.assertOwner(principal)
    const origin = await this.platform.origin(request.appId)
    if (!origin) throw new Error('No container of this app runs on this host.')
    const response = await this.fetchImpl(`${origin}${request.path}`, {
      method: request.method,
      headers: { 'content-type': 'application/json', [APP_MANAGEMENT_SIGNATURE_HEADER]: request.signature ?? '' },
      body: request.body ?? undefined,
      signal: AbortSignal.timeout(MANAGE_TIMEOUT_MS),
    })
    return { status: response.status, body: await response.text() }
  }
}
