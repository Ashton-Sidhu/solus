import { z } from 'zod'
import { failureError, type ApiResult, type SolusCloudApi } from '@solus/client-core/sdk/cloud-api'
import type { AppAccessSubject, AppSignIn } from '@solus/contracts/app-deployments'
import type { AccountReadRefusal } from '../../connection-credentials/account-reads'
import type { AppDeploymentSpec } from './app-platform'


const TIMEOUT_MS = 120_000

export interface CloudMachines {
  problem(): string | null
  run(appId: string, slug: string, env: AppDeploymentSpec['env']): Promise<{ address: string }>
  exists(appId: string): Promise<boolean>
  sleep(appId: string): Promise<void>
  remove(appId: string): Promise<void>
}

const machineSchema = z.object({ address: z.string().url() })
const machineStateSchema = z.object({ exists: z.boolean() })
const problemSchema = z.object({ error: z.object({ message: z.string() }) })

async function answerOf(response: Response | null): Promise<z.infer<ReturnType<typeof z.json>>> {
  if (!response) throw new Error('Solus Cloud did not answer.')
  const body = z.json().safeParse(await response.json().catch(() => null))
  if (!response.ok) throw new Error(problemSchema.safeParse(body.data).data?.error.message ?? `Solus Cloud refused the request for this app (${response.status}).`)
  return body.data ?? null
}

export interface SolusCloudAppsOptions {
  cloud: () => Promise<SolusCloudApi | AccountReadRefusal>
  isSignedIn: () => boolean
}

export class SolusCloudApps implements CloudMachines {
  constructor(private readonly options: SolusCloudAppsOptions) {}

  private async ask<T>(appId: string, send: (cloud: SolusCloudApi) => Promise<ApiResult<T>>): Promise<T> {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(appId)) throw new Error('This app has no name that Solus Cloud takes.')
    const cloud = await this.options.cloud()
    if ('refused' in cloud) throw new Error(cloud.message)
    const answer = await send(cloud)
    if (answer.kind === 'ok') return answer.value
    if (answer.kind === 'unreachable') throw new Error(`Solus Cloud is unreachable: ${answer.error.message}`)
    throw failureError(answer)
  }

  isSignedIn(): boolean {
    return this.options.isSignedIn()
  }

  problem(): string | null {
    return this.isSignedIn() ? null : 'Sign in to Solus on the host of the app to publish to Solus Cloud.'
  }

  async run(appId: string, slug: string, env: AppDeploymentSpec['env']): Promise<{ address: string }> {
    return this.ask(appId, (cloud) => cloud.startAppMachine({ path: { appId }, body: { slug, env }, timeoutMs: TIMEOUT_MS }))
  }

  async exists(appId: string): Promise<boolean> {
    return (await this.ask(appId, (cloud) => cloud.getAppMachine({ path: { appId }, timeoutMs: TIMEOUT_MS }))).exists
  }

  async sleep(appId: string): Promise<void> {
    await this.ask(appId, (cloud) => cloud.sleepAppMachine({ path: { appId }, timeoutMs: TIMEOUT_MS }))
  }

  async remove(appId: string): Promise<void> {
    await this.ask(appId, (cloud) => cloud.deleteAppMachine({ path: { appId }, timeoutMs: TIMEOUT_MS }))
  }

  async setAccess(appId: string, access: { slug: string; address: string; subjects: AppAccessSubject[] }): Promise<AppSignIn> {
    if (!this.isSignedIn()) throw new Error('Sign in to Solus on the host of the app to name the people who open it.')
    return this.ask(appId, (cloud) => cloud.setAppAccess({ path: { appId }, body: access, timeoutMs: TIMEOUT_MS }))
  }

  async removeAccess(appId: string): Promise<void> {
    await this.ask(appId, (cloud) => cloud.deleteAppAccess({ path: { appId }, timeoutMs: TIMEOUT_MS }))
  }
}

export interface WorkerMachinesOptions {
  url: string
  token: string
  name?: (appId: string) => string
  fetch?: typeof fetch
}

export function workerMachines(options: WorkerMachinesOptions): CloudMachines {
  const machine = (appId: string): string => {
    const name = options.name?.(appId) ?? `app-${appId.toLowerCase()}`
    if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(name)) throw new Error('This app has no name that the app Worker takes.')
    return name
  }
  const ask = (method: 'GET' | 'PUT' | 'POST' | 'DELETE', appId: string, operation = '', body?: { env: AppDeploymentSpec['env'] }) =>
    (options.fetch ?? fetch)(`${options.url.replace(/\/$/, '')}/_cloud/v1/apps/${machine(appId)}${operation}`, {
      method,
      headers: { authorization: `Bearer ${options.token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    }).catch(() => null)
  return {
    problem: () => null,
    run: async (appId, _slug, env) => machineSchema.parse(await answerOf(await ask('PUT', appId, '', { env }))),
    exists: async (appId) => machineStateSchema.parse(await answerOf(await ask('GET', appId))).exists,
    sleep: async (appId) => { await answerOf(await ask('POST', appId, '/sleep')) },
    remove: async (appId) => {
      const response = await ask('DELETE', appId)
      if (response?.status !== 404) await answerOf(response)
    },
  }
}
