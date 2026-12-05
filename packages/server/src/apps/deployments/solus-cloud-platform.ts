import { createLogger } from '../../logger'
import type { AppContainerStatus, AppDeploymentEndpoint, AppDeploymentSpec, AppPlatform, AppPlatformReadiness } from './app-platform'
import type { CloudMachines } from './cloud-machines'

const log = createLogger('apps', 'solus-cloud-platform.ts')

export class SolusCloudPlatform implements AppPlatform {
  readonly kind = 'solus-cloud'

  constructor(private readonly machines: CloudMachines) {}

  async readiness(spec: AppDeploymentSpec): Promise<AppPlatformReadiness> {
    if (spec.tailscaleAddress) return { ready: false, problem: 'An app on Solus Cloud has its own address. A Tailscale address is for an app in Docker.' }
    const problem = this.machines.problem()
    return problem === null ? { ready: true } : { ready: false, problem }
  }

  async run(spec: AppDeploymentSpec): Promise<AppDeploymentEndpoint> {
    const { address } = await this.machines.run(spec.appId, spec.slug, spec.env)
    log.info('app_cloud_machine_set', { appId: spec.appId })
    return { origin: address, address }
  }

  async stop(appId: string): Promise<void> {
    await this.machines.sleep(appId)
  }

  async status(appId: string): Promise<AppContainerStatus> {
    const exists = await this.machines.exists(appId)
    return { exists, running: exists }
  }

  async logs(): Promise<string> {
    throw new Error('Solus Cloud does not give the log of an app yet.')
  }

  async remove(appId: string): Promise<void> {
    await this.machines.remove(appId)
    log.info('app_cloud_machine_removed', { appId })
  }
}
