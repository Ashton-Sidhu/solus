import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'
import {
  APP_DEPLOYMENT_ENV,
  APP_WEBHOOK_PATH_PREFIX,
  appAccessModeSchema,
  appAccessSubjectSchema,
  appKeySchema,
  appLinkSecretSchema,
  appPlatformKindSchema,
  appPublishRequestSchema,
  appSecretEnvName,
  appSignInSchema,
  appVisitorRoleSchema,
  appWebhookSecretEnvName,
  type AppAccess,
  type AppAccessSubject,
  type AppDeploymentView,
  type AppManagementOperation,
  type AppPlatformKind,
  type AppPublishPlace,
  type AppPublishPlaces,
  type AppPublishReceipt,
  type AppPublishRequest,
  type AppSignIn,
  type AppVersionPush,
} from '@solus/contracts/app-deployments'
import { SECRET_SCHEMES } from '@solus/contracts/webhooks'
import { actorFor } from '../../admission/actor'
import { INTERNAL_PRINCIPAL, isHostOwner } from '../../admission/principal'
import type { AppRecord } from '../../data/apps/app-store'
import { readWebhookSecrets } from '../../data/webhooks/webhook-secrets'
import { createLogger } from '../../logger'
import { dataDir } from '../../platform/paths'
import { secretStore } from '../../platform/secrets'
import { emitAppActivity } from '../app-events'
import type { AppSecretValues } from '../app-secrets'
import type { StoredValue } from '../app-storage'
import type { AppAuthority, AppLifecyclePart, Apps } from '../apps'
import { newAppKey } from '../runtime/management-signature'
import type { AppDeploymentSpec, AppPlatform } from './app-platform'
import { DeploymentClient } from './deployment-client'

const log = createLogger('apps', 'app-deployments.ts')


const recordSchema = z.object({
  appId: z.string().regex(/^[A-Za-z0-9_-]{1,64}$/),
  platform: appPlatformKindSchema,
  hostId: z.string().nullable().default(null),
  hostLabel: z.string().nullable().default(null),
  tailscaleAddress: z.boolean(),
  access: appAccessModeSchema,
  role: appVisitorRoleSchema,
  subjects: z.array(appAccessSubjectSchema).default([]),
  signIn: appSignInSchema.nullable().default(null),
  webhooks: z.array(z.string()).default([]),
  origin: z.string().min(1),
  address: z.string().min(1),
  version: z.number().int().positive(),
  secretsDigest: z.string(),
  /** Push again by itself when a bound vault item changes (docs/plans/password-vault.md §8.2). */
  updateOnSecretChange: z.boolean().default(true),
  secretUpdate: z.union([z.object({ status: z.literal('pending') }), z.object({ status: z.literal('failed'), reason: z.string() })]).nullable().default(null),
  createdAt: z.number(),
  publishedAt: z.number(),
})
type DeploymentRecord = z.infer<typeof recordSchema>
type DeploymentPlace = Pick<DeploymentRecord, 'platform' | 'hostId'>

export interface ConnectedContainerHost {
  id: string
  label: string
  platform: AppPlatform
}

const storedSecretsSchema = z.object({ key: appKeySchema, linkSecret: appLinkSecretSchema })
type StoredSecrets = z.infer<typeof storedSecretsSchema>

export interface AppDeploymentsOptions {
  platforms: readonly AppPlatform[]
  runtimeImage: () => string
  solusUrl: (platform: AppPlatformKind, hostId: string | null) => string | Promise<string>
  connectedHosts?: {
    list(): Promise<{ id: string; label: string }[]>
    connect(hostId: string): Promise<ConnectedContainerHost>
  }
  hasTailscaleKey?: () => boolean
  signIn?: {
    isSignedIn(): boolean
    setAccess(appId: string, access: { slug: string; address: string; subjects: readonly AppAccessSubject[] }): Promise<AppSignIn>
    removeAccess(appId: string): Promise<void>
  }
  root?: () => string
  now?: () => number
  /** How long after a secret change the push waits for more changes. */
  secretPushDelayMs?: number
}

function digest(text: string): Buffer {
  return createHash('sha256').update(text).digest()
}

function envDigest(secrets: AppSecretValues, webhookSecrets: AppSecretValues): string {
  const sorted = (values: AppSecretValues) => Object.entries(values).sort(([a], [b]) => a.localeCompare(b))
  return digest(JSON.stringify(Object.keys(webhookSecrets).length === 0 ? sorted(secrets) : [sorted(secrets), sorted(webhookSecrets)])).toString('hex')
}

function webhookSecretsOf(app: AppRecord, push: AppVersionPush): AppSecretValues {
  const secrets: AppSecretValues = {}
  for (const declared of push.build.descriptor.webhooks) {
    const webhookId = app.webhookIds[declared.name]
    const secret = webhookId && SECRET_SCHEMES.includes(declared.verify.scheme) ? readWebhookSecrets(webhookId)?.secret : undefined
    if (secret) secrets[declared.name] = secret
  }
  return secrets
}

type PublishChoices = DeploymentPlace & Pick<DeploymentRecord, 'hostLabel' | 'tailscaleAddress' | 'access' | 'role' | 'subjects'>

function publishChoices(request: z.infer<typeof appPublishRequestSchema>, existing: DeploymentRecord | null): PublishChoices {
  return {
    platform: request.platform ?? existing?.platform ?? 'docker',
    hostId: request.hostId === undefined ? existing?.hostId ?? null : request.hostId,
    hostLabel: null,
    tailscaleAddress: request.tailscaleAddress ?? existing?.tailscaleAddress ?? false,
    access: request.access ?? existing?.access ?? 'link',
    role: request.role ?? existing?.role ?? 'editor',
    subjects: request.subjects ?? existing?.subjects ?? [],
  }
}

function assertSamePlace(existing: DeploymentRecord, place: DeploymentPlace): void {
  if (existing.platform !== place.platform) throw new Error(`This app is published to ${existing.platform}. Unpublish it before you publish it to ${place.platform}.`)
  if (existing.hostId !== place.hostId) throw new Error(`This app is published on ${existing.hostLabel ?? 'this host'}. Unpublish it before you publish it on another host.`)
}

function assertMayPublish(authority: AppAuthority): void {
  if (authority.principal.kind !== 'system' && !isHostOwner(authority.principal)) throw new Error('Only the owner of this host can publish its apps.')
}

/** Changes that come within this time of each other give one push. */
const SECRET_PUSH_DELAY_MS = 2_000

export class AppDeployments implements AppLifecyclePart {
  private readonly pendingSecretPushes = new Set<string>()
  private secretPushTimer: ReturnType<typeof setTimeout> | null = null
  private keyDigests: Map<string, Buffer> | null = null
  private readonly root: () => string
  private readonly now: () => number

  constructor(private readonly apps: Pick<Apps, 'published' | 'record'>, private readonly options: AppDeploymentsOptions) {
    this.root = options.root ?? (() => join(dataDir(), 'apps', 'deployments'))
    this.now = options.now ?? Date.now
  }

  private file(appId: string): string {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(appId)) throw new Error('This app has no deployment: its id is not a file name.')
    return join(this.root(), `${appId}.json`)
  }

  private secretsPath(appId: string): string {
    const dir = join(dataDir(), 'app-secrets')
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    return join(dir, `deployment-${appId}.bin`)
  }

  private secretsOf(appId: string): StoredSecrets | null {
    return secretStore().loadJson(`app-deployment-${appId}`, this.secretsPath(appId), storedSecretsSchema)
  }

  private async platformOf(place: DeploymentPlace): Promise<AppPlatform> {
    if (place.hostId !== null) return (await this.connectedHost(place)).platform
    const platform = this.options.platforms.find((entry) => entry.kind === place.platform)
    if (!platform) throw new Error(`This Solus cannot publish to ${place.platform}.`)
    return platform
  }

  private async connectedHost(place: DeploymentPlace): Promise<ConnectedContainerHost> {
    if (place.platform !== 'docker') throw new Error('Only a deployment in Docker runs on a connected host.')
    if (place.hostId === null || !this.options.connectedHosts) throw new Error('This Solus reaches no other host.')
    return this.options.connectedHosts.connect(place.hostId)
  }

  async publishPlaces(authority: AppAuthority): Promise<AppPublishPlaces> {
    assertMayPublish(authority)
    const probe: AppDeploymentSpec = { appId: 'probe', slug: 'probe', env: {}, tailscaleAddress: false }
    const own = await Promise.all(this.options.platforms.map(async (platform): Promise<AppPublishPlace> => {
      const readiness = await platform.readiness(probe).catch((error: Error) => ({ ready: false as const, problem: error.message }))
      return { platform: platform.kind, host: null, problem: readiness.ready ? null : readiness.problem }
    }))
    const hosts = await this.options.connectedHosts?.list().catch(() => []) ?? []
    const connected = hosts.map((host): AppPublishPlace => ({ platform: 'docker', host, problem: null }))
    const places = [...own.filter((place) => place.platform === 'docker'), ...connected, ...own.filter((place) => place.platform !== 'docker')]
    return { places, hasTailscaleKey: this.options.hasTailscaleKey?.() ?? false, canNamePeople: this.options.signIn?.isSignedIn() ?? false }
  }

  async callOperation(appId: string, request: AppManagementOperation): Promise<StoredValue> {
    const record = await this.record(appId)
    const stored = record ? this.secretsOf(appId) : null
    if (!record || !stored) throw new Error('This app is not published.')
    return this.clientOf(await this.platformOf(record), record, stored.key).callOperation(request)
  }

  private clientOf(platform: AppPlatform, record: Pick<DeploymentRecord, 'appId' | 'origin'>, key: string): DeploymentClient {
    return new DeploymentClient(record.origin, key, platform.management?.(record.appId))
  }

  private async record(appId: string): Promise<DeploymentRecord | null> {
    const text = await readFile(this.file(appId), 'utf8').catch(() => null)
    const parsed = text === null ? null : recordSchema.safeParse(JSON.parse(text))
    return parsed?.success ? parsed.data : null
  }

  private async save(record: DeploymentRecord): Promise<void> {
    await mkdir(this.root(), { recursive: true, mode: 0o700 })
    await writeFile(this.file(record.appId), JSON.stringify(record), { mode: 0o600 })
  }

  private async spec(app: AppRecord, place: DeploymentPlace & Pick<DeploymentRecord, 'tailscaleAddress'>, key: string, secrets: AppSecretValues, webhookSecrets: AppSecretValues): Promise<AppDeploymentSpec> {
    return {
      appId: app.id,
      slug: app.slug,
      tailscaleAddress: place.tailscaleAddress,
      env: {
        [APP_DEPLOYMENT_ENV.appKey]: key,
        [APP_DEPLOYMENT_ENV.solusUrl]: await this.options.solusUrl(place.platform, place.hostId),
        ...Object.fromEntries(Object.entries(secrets).map(([name, value]) => [appSecretEnvName(name), value])),
        ...Object.fromEntries(Object.entries(webhookSecrets).map(([name, value]) => [appWebhookSecretEnvName(name), value])),
      },
    }
  }

  async publish(authority: AppAuthority, input: AppPublishRequest, versionNumber?: number): Promise<AppPublishReceipt> {
    const asked = appPublishRequestSchema.parse(input)
    const { app, push, secrets } = await this.apps.published(authority, asked.appId, versionNumber)
    const existing = await this.record(app.id)
    const stored = existing ? this.secretsOf(app.id) : null
    const request = publishChoices(asked, existing)
    const host = request.hostId === null ? null : await this.connectedHost(request)
    if (host) Object.assign(request, { hostId: host.id, hostLabel: host.label })
    const place: DeploymentPlace = request
    if (existing) assertSamePlace(existing, place)
    if (request.access === 'people' && !this.options.signIn?.isSignedIn()) throw new Error('Sign in to Solus on the host of the app to name the people who open it.')
    const kept: StoredSecrets = { key: stored?.key ?? newAppKey(), linkSecret: stored && !asked.newLink ? stored.linkSecret : randomBytes(32).toString('base64url') }
    const isNew = !existing || !stored
    const at = this.now()

    const platform = host?.platform ?? await this.platformOf(place)
    const current = await this.container(platform, app, request, isNew ? null : existing, kept.key, { app: secrets, webhooks: webhookSecretsOf(app, push) }, push.number, at)
    secretStore().saveJson(`app-deployment-${app.id}`, this.secretsPath(app.id), kept)
    await this.save(current)
    this.keyDigests = null

    const client = this.clientOf(platform, current, kept.key)
    const receipt = await client.ready()
      .then(async () => client.pushVersion({ ...push, access: await this.accessOf(app, current, request, kept.linkSecret) }))
      .catch(async (error: Error) => {
        if (isNew) await this.discard(current)
        throw error
      })
    if (!receipt.active && isNew) {
      await this.discard(current)
      throw new Error(`The app did not start in its deployment: ${receipt.error ?? 'no reason given'}`)
    }
    const next: DeploymentRecord = { ...current, access: request.access, role: request.role, subjects: request.subjects, updateOnSecretChange: asked.updateOnSecretChange ?? existing?.updateOnSecretChange ?? true, secretUpdate: null }
    if (receipt.active) {
      next.webhooks = push.build.descriptor.webhooks.map((webhook) => webhook.name)
      next.version = push.number
      next.publishedAt = at
    }
    await this.save(next)
    emitAppActivity(app.id, 'deployment')
    log.info('app_published', { appId: app.id, version: push.number, platform: next.platform, active: receipt.active })
    return { deployment: await this.viewOf(next, kept), active: receipt.active, error: receipt.error }
  }

  private async container(platform: AppPlatform, app: AppRecord, request: PublishChoices, existing: DeploymentRecord | null, key: string, secrets: { app: AppSecretValues; webhooks: AppSecretValues }, version: number, at: number): Promise<DeploymentRecord> {
    const place: DeploymentPlace = request
    const secretsDigest = envDigest(secrets.app, secrets.webhooks)
    const isCurrent = existing !== null && existing.tailscaleAddress === request.tailscaleAddress && existing.secretsDigest === secretsDigest
    if (existing && isCurrent && (await platform.status(app.id)).running) return existing
    const spec = await this.spec(app, request, key, secrets.app, secrets.webhooks)
    const readiness = await platform.readiness(spec)
    if (!readiness.ready) throw new Error(readiness.problem)
    const endpoint = await platform.run(spec)
    return {
      appId: app.id, ...place, hostLabel: request.hostLabel,
      tailscaleAddress: request.tailscaleAddress, access: request.access, role: request.role,
      subjects: existing?.subjects ?? [], signIn: existing?.signIn ?? null, webhooks: existing?.webhooks ?? [],
      origin: endpoint.origin, address: endpoint.address, version: existing?.version ?? version, secretsDigest,
      updateOnSecretChange: existing?.updateOnSecretChange ?? true, secretUpdate: existing?.secretUpdate ?? null,
      createdAt: existing?.createdAt ?? at, publishedAt: existing?.publishedAt ?? at,
    }
  }

  private async accessOf(app: AppRecord, current: DeploymentRecord, request: PublishChoices, linkSecret: string): Promise<AppAccess> {
    const access: AppAccess = { mode: request.access, role: request.role, linkSecret }
    if (request.access === 'people') {
      if (!this.options.signIn) throw new Error('This Solus has no account to sign people in with.')
      current.signIn = await this.options.signIn.setAccess(app.id, { slug: app.slug, address: current.address, subjects: request.subjects })
      access.signIn = current.signIn
    } else if (current.signIn) {
      await this.options.signIn?.removeAccess(app.id).catch((error) => log.warn('app_sign_in_remove_failed', { appId: app.id, error: error instanceof Error ? error.message : String(error) }))
      current.signIn = null
    }
    return access
  }

  private async discard(place: DeploymentPlace & Pick<DeploymentRecord, 'appId' | 'signIn'>, mustRemove = false): Promise<void> {
    const { appId } = place
    const removed = this.platformOf(place).then((platform) => platform.remove(appId))
    if (mustRemove) await removed
    else await removed.catch((error) => log.warn('app_deployment_remove_failed', { appId, error: error instanceof Error ? error.message : String(error) }))
    if (place.signIn) await this.options.signIn?.removeAccess(appId).catch((error) => log.warn('app_sign_in_remove_failed', { appId, error: error instanceof Error ? error.message : String(error) }))
    await rm(this.file(appId), { force: true })
    secretStore().remove(`app-deployment-${appId}`, this.secretsPath(appId))
    this.keyDigests = null
    emitAppActivity(appId, 'deployment')
  }

  private async viewOf(record: DeploymentRecord, stored: StoredSecrets): Promise<AppDeploymentView> {
    const platform = await this.platformOf(record).catch(() => null)
    const container = platform ? await platform.status(record.appId).catch(() => null) : null
    const running = container?.running ?? false
    const status = platform && running ? await this.clientOf(platform, record, stored.key).status().catch(() => null) : null
    return {
      platform: record.platform,
      host: record.hostId === null ? null : { id: record.hostId, label: record.hostLabel ?? record.hostId, isReachable: container !== null },
      tailscaleAddress: record.tailscaleAddress,
      access: record.access,
      role: record.role,
      subjects: record.subjects,
      webhooks: record.webhooks.map((name) => ({ name, url: `${record.address}${APP_WEBHOOK_PATH_PREFIX}${name}` })),
      address: record.address,
      link: record.access === 'link' ? `${record.address}/#${stored.linkSecret}` : record.address,
      version: record.version,
      publishedAt: record.publishedAt,
      createdAt: record.createdAt,
      running,
      status,
      updateOnSecretChange: record.updateOnSecretChange,
      secretUpdate: record.secretUpdate,
    }
  }

  /**
   * Bound vault items of these apps changed (docs/plans/password-vault.md §8.2).
   * A deployment with "Update when secrets change" pushes again; another one
   * shows that a secret changed. The values are resolved before the container
   * is touched, so an item that cannot be read leaves the old container running.
   * Changes that come together give one push for each app.
   */
  secretsChanged(appIds: string[]): void {
    for (const appId of appIds) this.pendingSecretPushes.add(appId)
    if (this.secretPushTimer) return
    this.secretPushTimer = setTimeout(() => {
      this.secretPushTimer = null
      const appIds = [...this.pendingSecretPushes]
      this.pendingSecretPushes.clear()
      void this.pushChangedSecrets(appIds)
    }, this.options.secretPushDelayMs ?? SECRET_PUSH_DELAY_MS)
    this.secretPushTimer.unref?.()
  }

  private async pushChangedSecrets(appIds: string[]): Promise<void> {
    const authority: AppAuthority = { principal: INTERNAL_PRINCIPAL, actor: actorFor(INTERNAL_PRINCIPAL) }
    for (const appId of appIds) {
      const record = await this.record(appId)
      if (!record) continue
      if (!record.updateOnSecretChange) {
        await this.save({ ...record, secretUpdate: { status: 'pending' } })
        emitAppActivity(appId, 'deployment')
        continue
      }
      try {
        // The version that is published goes again with the new values: a deploy in Solus is not a publish.
        const receipt = await this.publish(authority, { appId }, record.version)
        if (!receipt.active) throw new Error(receipt.error ?? 'The app did not start with the new secrets.')
        log.info('app_secrets_pushed', { appId })
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error)
        const latest = await this.record(appId)
        if (latest) await this.save({ ...latest, secretUpdate: { status: 'failed', reason } })
        emitAppActivity(appId, 'deployment')
        log.warn('app_secrets_push_failed', { appId, error: reason })
      }
    }
  }

  async view(authority: AppAuthority, idOrSlug: string): Promise<AppDeploymentView | null> {
    const app = await this.apps.record(authority, idOrSlug)
    const record = await this.record(app.id)
    const stored = record ? this.secretsOf(app.id) : null
    return record && stored ? this.viewOf(record, stored) : null
  }

  async logs(authority: AppAuthority, idOrSlug: string, lines: number): Promise<string> {
    const app = await this.apps.record(authority, idOrSlug)
    const record = await this.record(app.id)
    if (!record) throw new Error('This app is not published.')
    return (await this.platformOf(record)).logs(app.id, lines)
  }

  async unpublish(authority: AppAuthority, idOrSlug: string): Promise<void> {
    const app = await this.apps.record(authority, idOrSlug)
    const record = await this.record(app.id)
    if (!record) return
    await this.discard(record, record.hostId !== null)
    log.info('app_unpublished', { appId: app.id })
  }

  async exportImage(authority: AppAuthority, idOrSlug: string, folder: string): Promise<{ folder: string; version: number; env: string[] }> {
    const { app, push, secrets } = await this.apps.published(authority, idOrSlug)
    const env = Object.keys(secrets).map(appSecretEnvName)
    await mkdir(folder, { recursive: true })
    await writeFile(join(folder, 'version.json'), JSON.stringify(push))
    await writeFile(join(folder, 'Dockerfile'), [
      `# ${app.slug}, version ${push.number}: a self-contained image of a Solus app (docs/plans/app-deploy.md).`,
      `FROM ${this.options.runtimeImage()}`,
      'COPY --chown=node:node version.json /app/version.json',
      `ENV ${APP_DEPLOYMENT_ENV.versionFile}=/app/version.json`,
      '',
    ].join('\n'))
    await writeFile(join(folder, 'README.md'), [
      `# ${app.slug}, version ${push.number}`,
      '',
      'Build and run:',
      '',
      '```sh',
      `docker build -t ${app.slug}:${push.number} .`,
      `docker run -d -p 8080:8080 -v ${app.slug}-data:/data -e ${APP_DEPLOYMENT_ENV.linkSecret}=<43 characters> ${env.map((name) => `-e ${name}=<value> `).join('')}${app.slug}:${push.number}`,
      '```',
      '',
      `- The app is private: open it at \`http://<address>/#<the link secret>\`. Set \`${APP_DEPLOYMENT_ENV.access}=public\` to answer each person.`,
      `- \`${APP_DEPLOYMENT_ENV.role}=viewer\` lets a visitor run queries only.`,
      '- The data is in the volume at `/data`.',
      '- This image has no Solus: a tool of an integration and a signal do not work in it.',
      ...(env.length ? ['- The app declares these secrets: ' + env.map((name) => `\`${name}\``).join(', ') + '.'] : []),
      '',
    ].join('\n'))
    log.info('app_image_exported', { appId: app.id, version: push.number })
    return { folder, version: push.number, env }
  }

  async activated(): Promise<void> {}

  async removed(app: AppRecord): Promise<void> {
    const record = await this.record(app.id)
    if (record) await this.discard(record)
  }

  async publishedOfKey(key: string): Promise<{ appId: string; version: number } | null> {
    if (!appKeySchema.safeParse(key).success) return null
    if (!this.keyDigests) {
      const digests = new Map<string, Buffer>()
      for (const entry of await readdir(this.root()).catch(() => [])) {
        const appId = entry.endsWith('.json') ? entry.slice(0, -'.json'.length) : null
        const stored = appId ? this.secretsOf(appId) : null
        if (appId && stored) digests.set(appId, digest(stored.key))
      }
      this.keyDigests = digests
    }
    const asked = digest(key)
    for (const [appId, stored] of this.keyDigests) {
      if (!timingSafeEqual(stored, asked)) continue
      const record = await this.record(appId)
      return record ? { appId, version: record.version } : null
    }
    return null
  }
}
