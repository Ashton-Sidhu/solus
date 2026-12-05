import type { AppPlatformKind } from '@solus/contracts/app-deployments'


export interface AppDeploymentSpec {
  appId: string
  slug: string
  env: { [name: string]: string }
  tailscaleAddress: boolean
}

export interface AppDeploymentEndpoint {
  origin: string
  address: string
}

export type AppPlatformReadiness = { ready: true } | { ready: false; problem: string }

export interface AppContainerStatus {
  exists: boolean
  running: boolean
}

export type ManagementFetch = (url: string, init: { method?: string; headers?: { [name: string]: string }; body?: string; signal?: AbortSignal }) => Promise<Response>

export interface AppPlatform {
  readonly kind: AppPlatformKind
  readiness(spec: AppDeploymentSpec): Promise<AppPlatformReadiness>
  run(spec: AppDeploymentSpec): Promise<AppDeploymentEndpoint>
  status(appId: string): Promise<AppContainerStatus>
  logs(appId: string, lines: number): Promise<string>
  remove(appId: string): Promise<void>
  management?(appId: string): ManagementFetch
}
