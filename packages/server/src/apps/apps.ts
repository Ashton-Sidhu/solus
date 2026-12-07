import { createHash, randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import { z } from 'zod'
import {
  APP_ICON_FILE,
  APP_PROTOCOL,
  appDescriptorSchema,
  appConfigValueProblem,
  appSlugOf,
  describeAppPermissions,
  parseAppCallName,
  resolveAppConfig,
  type AppBuildLog,
  type AppCallDetail,
  type AppCallTarget,
  type AppCallView,
  type AppCaller,
  type AppConfigValue,
  type AppDescriptor,
  type AppFileView,
  type AppIcon,
  type AppCallStats,
  type AppMetrics,
  type AppRevisionDiff,
  type AppRevisionView,
  type AppOperationAgentSetting,
  type AppState,
  type AppStepSource,
  type AppStorageOperation,
  type AppSummary,
  type AppUi,
  type AppUiPage,
  APP_MENU_BAR_FILE,
  appMenuBarPageSize,
  type AppUpdate,
  type AppVersionDiff,
  type AppSecretState,
  type AppVersionView,
} from '@solus/contracts/apps'
import type { AppServiceTool, AppUiIdentity, AppVersionPush } from '@solus/contracts/app-deployments'
import { isConnectionProvider } from '@solus/contracts/connections'
import { userKey, type Attribution } from '@solus/contracts/user'
import { ownerKeyOf, type Actor } from '../admission/actor'
import { ANY_ORGANIZATION, isHostOwner, organizationForNew, recordScopeOf, type Principal, type RecordScope } from '../admission/principal'
import {
  activateVersion,
  callCountsSince,
  deleteApp,
  failVersion,
  insertApp,
  insertVersion,
  lastCallTimes,
  latestVersionNumber,
  listApps,
  listCalls,
  listVersions,
  loadApp,
  loadCall,
  loadVersion,
  saveApp,
  saveVersionBuild,
  slugIsTaken,
  type AppCallFilter,
  type AppRecord,
  type AppVersionRecord,
} from '../data/apps/app-store'
import type { AppPreviewArguments, AppPreviewHost, AppPreviewValue } from '../data/works/artifact-preview'
import type { IntegrationGateway } from '../integrations/gateway'
import type { IntegrationStore } from '../integrations/integration-store'
import { hostAttribution } from '../data/stored-attribution'
import { hostUserKey } from '../host/host-user'
import { createLogger } from '../logger'
import { AppBuildError, type AppBuilder } from './app-builder'
import { emitAppDataChanged, emitAppsChanged } from './app-events'
import type { AppFiles } from './app-files'
import type { AppConnections } from './app-connections'
import type { AppModelCalls } from './app-model-calls'
import { AppIntegrationCalls } from './app-integrations'
import { appCallStats, appMetrics, beginCall, callDetail, callView, forgetCallCounts } from './app-observability'
import {
  BACKEND_FILE,
  MIGRATIONS_FOLDER,
  UI_FILE,
  AppProjectError,
  buildFiles,
  checkAppIcon,
  readProjectOrigin,
  readProjectSource,
  removeProjectFolder,
  writeProjectOrigin,
  type AppBuild,
  type AppMigration,
  type AppProjectRemoval,
} from './app-project'
import { AppRevisionConflict, type AppRepositories } from './app-repository'
import { AppOperationError, type AppRun, type AppRunnerHost, type AppRunners } from './app-runners'
import { scheduleTriggerProblem } from './app-schedules'
import { vault } from '../vault/vault'
import { readAppSecretBindings, removeAppSecrets, resolveAppSecrets, writeAppSecret, type AppSecretBinding, type AppSecretValues } from './app-secrets'
import type { AppArrivedSignal, AppSignalSource } from './app-signals'
import type { AppStorage, StoredValue } from './app-storage'
import { appIconHash } from './app-icon'
import { appSummary, appSummaryOf } from './app-summaries'
import { findStepPlace, readStepSourceFiles } from './app-step-source'
import type { AppRunnableLookup, AppWorkflowRunFace } from './app-workflows'

const log = createLogger('apps', 'apps.ts')

const APP_UNAVAILABLE = 'This app is not available.'
const SUMMARY_AFTER_CALL_MS = 10_000
const DAY_MS = 24 * 60 * 60_000

const inputSchema = z.record(z.string(), z.json())
type CallInput = z.infer<typeof inputSchema>
const storageKeySchema = z.object({ key: z.string() })
const storageSetSchema = storageKeySchema.extend({ value: z.json() })

const toolRequestSchema = z.object({ slug: z.string(), tool: z.string(), input: z.json() })
const fileIdSchema = z.object({ id: z.string() })
const workflowStartSchema = z.object({ workflow: z.string(), input: z.json(), key: z.string().nullable() })
const workflowRunSchema = z.object({ runId: z.string() })
const workflowListSchema = z.object({ workflow: z.string().nullable(), limit: z.number().nullable() })

export interface AppAuthority {
  principal: Principal
  actor: Actor
}

export interface AppLifecyclePart {
  activated(app: AppRecord, descriptor: AppDescriptor): Promise<void>
  removed(app: AppRecord): Promise<void>
}

export interface AppRemoteTools {
  call(request: AppServiceTool): Promise<StoredValue>
}

export function uiIdentityOf(authority: AppAuthority): AppUiIdentity {
  const { user } = authority.actor
  return user ? { user: { id: userKey(user.id), name: user.displayName }, role: 'owner' } : { role: 'owner' }
}

export type AppModelCallsPart = Pick<AppModelCalls, 'hostRequest' | 'uiCall'>

export interface AppWorkflowControls {
  startRun(app: AppRecord, version: AppVersionRecord, workflow: string, input: StoredValue, key: string | null, startedBy: AppCaller): Promise<AppWorkflowRunFace>
  getRun(app: AppRecord, runId: string): Promise<AppWorkflowRunFace | null>
  listRunFaces(app: AppRecord, options: { workflow: string | null; limit: number | null }): Promise<AppWorkflowRunFace[]>
  terminateRun(app: AppRecord, runId: string): Promise<AppWorkflowRunFace>
  resume(appId: string): Promise<void>
}

export interface AppSignalSink {
  emitted(app: AppRecord, descriptor: AppDescriptor, signals: readonly AppArrivedSignal[], source: AppSignalSource): Promise<void>
}

export interface AppSaveInput {
  project: string
  app?: string
  name?: string
  message?: string
  createdBy: Attribution
}

export interface AppDeletion {
  deleted: boolean
  project: string | null
  projectRemoval: AppProjectRemoval | 'failed' | null
}

export interface AppSaveResult {
  app: AppSummary
  revision: string
  created: boolean
  removed: string[]
}

export interface AppDeployInput {
  app: string
  revision?: string
  createdBy: Attribution
  sessionId?: string | null
}

export interface AppDeployResult {
  app: AppSummary
  version: number
  active: boolean
  error: string | null
  buildLog: string | null
  permissionsNotice: string | null
  secretsMissing: string[]
}

export interface AppsDeps {
  gateway: Pick<IntegrationGateway, 'callAppTool' | 'toolsFor' | 'connectionStatus'>
  integrations: Pick<IntegrationStore, 'getBySlug'>
  connections: AppConnections
  storage: AppStorage
  runners: AppRunners
  repositories: AppRepositories
  builder: AppBuilder
  files: AppFiles
  runAs?: <T>(personKey: string | null, run: () => T) => T
  remoteTools?: AppRemoteTools
}

interface LoadedBuild {
  version: number
  backend: string | null
  migrations: AppMigration[]
  ui: string | null | undefined
  menuBar: string | null | undefined
}

function previewRefusal(name: string, target: AppCallTarget | null): string {
  if (!target) return `A preview cannot call ${name}.`
  return target.kind === 'models' ? 'A preview does not call a model.' : `A preview cannot call ${name}.`
}

function declaredName(source: readonly { path: string; bytes: Buffer }[]): string | null {
  const entry = source.find((file) => file.path === 'app.ts' || file.path === 'app.js')
  const declared = entry ?? source.find((file) => file.path === 'index.ts')
  const match = declared && /(?:defineApp|App\.layer)\s*\(\s*\{[\s\S]*?\bname\s*:\s*(['"`])((?:(?!\1)[^\\\n])+)\1/.exec(declared.bytes.toString('utf8'))
  return match?.[2]?.trim() || null
}

function ownerText(text: string | null, manifest: string): string | null {
  const trimmed = text?.trim() ?? ''
  return trimmed === '' || trimmed === manifest ? null : trimmed
}

function short(commit: string | null): string {
  return commit ? commit.slice(0, 7) : 'none'
}

export class Apps {
  private readonly builds = new Map<string, LoadedBuild>()
  private readonly lifecycle: AppLifecyclePart[] = []
  private workflows: AppWorkflowControls | null = null
  private signals: AppSignalSink | null = null
  private modelCalls: AppModelCallsPart | null = null
  private readonly integrationCalls: AppIntegrationCalls
  private readonly summaryTimers = new Map<string, ReturnType<typeof setTimeout>>()

  constructor(private readonly deps: AppsDeps) {
    this.integrationCalls = new AppIntegrationCalls(deps)
  }

  addLifecyclePart(part: AppLifecyclePart): void {
    this.lifecycle.push(part)
  }

  useWorkflows(workflows: AppWorkflowControls): void {
    this.workflows = workflows
  }

  useSignals(signals: AppSignalSink): void {
    this.signals = signals
  }

  useModelCalls(modelCalls: AppModelCallsPart): void {
    this.modelCalls = modelCalls
  }


  async list(authority: AppAuthority): Promise<AppSummary[]> {
    if (!mayUseApps(authority.principal)) return []
    const records = await listApps(recordScopeOf(authority.principal))
    const ids = records.map((record) => record.id)
    const lastCalls = await lastCallTimes(ids)
    const counts = await callCountsSince(ids, Date.now() - DAY_MS)
    return Promise.all(records.map((record) => appSummary(record, {
      lastCallAt: lastCalls.get(record.id) ?? null, calls24h: counts.get(record.id)?.calls ?? 0, failed24h: counts.get(record.id)?.failed ?? 0,
    })))
  }

  async read(authority: AppAuthority, idOrSlug: string): Promise<AppState> {
    return this.state(await this.app(authority, idOrSlug), authority)
  }

  async ui(authority: AppAuthority, idOrSlug: string, page: AppUiPage = 'main'): Promise<AppUi | null> {
    const app = await this.app(authority, idOrSlug)
    const version = await this.activeVersion(app)
    if (!version?.hasUi) return null
    const build = await this.build(app, version)
    const { repositories } = this.deps
    if (build.ui === undefined) build.ui = (await repositories.readFile(app.repository, version.buildCommit, UI_FILE))?.toString('utf8') ?? null
    if (build.menuBar === undefined) build.menuBar = (await repositories.readFile(app.repository, version.buildCommit, APP_MENU_BAR_FILE))?.toString('utf8') ?? null
    const html = page === 'menubar' ? build.menuBar : build.ui
    if (html === null) return null
    return { version: version.number, html, menuBarPage: build.menuBar === null ? null : appMenuBarPageSize(build.menuBar) }
  }

  async icon(authority: AppAuthority, idOrSlug: string): Promise<AppIcon | null> {
    const app = await this.app(authority, idOrSlug)
    const version = await this.activeVersion(app)
    if (!version?.iconHash) return null
    const svg = (await this.deps.repositories.readFile(app.repository, version.buildCommit, APP_ICON_FILE))?.toString('utf8') ?? null
    return svg === null ? null : { hash: version.iconHash, svg }
  }

  async versions(authority: AppAuthority, idOrSlug: string): Promise<AppVersionView[]> {
    const app = await this.app(authority, idOrSlug)
    return (await listVersions(app.id)).map((version): AppVersionView => ({
      number: version.number,
      state: version.state,
      error: version.error,
      message: version.message,
      createdAt: version.createdAt,
      createdBy: version.createdBy,
      permissionsNotice: version.state === 'building' ? null : describeAppPermissions(version.descriptor.permissions, version.hasBackend),
      operationCount: version.descriptor.operations.length,
      hasUi: version.hasUi,
      revision: version.sourceCommit,
      protocol: version.descriptor.solusApp,
      buildMs: version.buildMs,
      activations: version.activations,
    }))
  }

  async revisions(authority: AppAuthority, idOrSlug: string): Promise<AppRevisionView[]> {
    const app = await this.app(authority, idOrSlug)
    const versions = await listVersions(app.id)
    return (await this.deps.repositories.revisions(app.repository)).map((revision): AppRevisionView => ({
      ...revision,
      versions: versions.filter((version) => version.sourceCommit === revision.commit).map((version) => version.number).sort((a, b) => a - b),
    }))
  }

  async versionDiff(authority: AppAuthority, idOrSlug: string, number: number): Promise<AppVersionDiff> {
    const app = await this.app(authority, idOrSlug)
    const version = await loadVersion(app.id, number)
    if (!version) throw new Error(`This app has no version ${number}.`)
    const before = number > 1 ? await loadVersion(app.id, number - 1) : null
    const { patch, truncated } = await this.deps.repositories.diff(app.repository, before?.sourceCommit ?? null, version.sourceCommit)
    return { version: number, base: before?.number ?? null, patch, truncated }
  }

  async revisionDiff(authority: AppAuthority, idOrSlug: string, commit: string, against?: string): Promise<AppRevisionDiff> {
    const app = await this.app(authority, idOrSlug)
    for (const revision of against ? [commit, against] : [commit]) {
      if (!(await this.deps.repositories.hasRevision(app.repository, revision))) throw new Error('This app has no such revision.')
    }
    const base = against ?? await this.deps.repositories.parentOf(app.repository, commit)
    const { patch, truncated } = await this.deps.repositories.diff(app.repository, base, commit)
    return { commit, base, patch, truncated }
  }

  async stepSource(authority: AppAuthority, idOrSlug: string, request: { workflow: string; step: string; version?: number }): Promise<AppStepSource | null> {
    const app = await this.app(authority, idOrSlug)
    const version = request.version === undefined ? await this.requireActiveVersion(app) : await loadVersion(app.id, request.version)
    if (!version) throw new Error(`This app has no version ${request.version}.`)
    const { repositories } = this.deps
    const files = await readStepSourceFiles(await repositories.listFiles(app.repository, version.sourceCommit), (path) => repositories.readFile(app.repository, version.sourceCommit, path))
    const place = findStepPlace(files, request.workflow, request.step)
    const file = place && files.find((candidate) => candidate.path === place.path)
    return place && file ? { version: version.number, ...place, text: file.text } : null
  }

  async buildLog(authority: AppAuthority, idOrSlug: string, number: number): Promise<AppBuildLog> {
    const app = await this.app(authority, idOrSlug)
    const version = await loadVersion(app.id, number)
    if (!version) throw new Error(`This app has no version ${number}.`)
    return { version: number, log: version.buildLog ?? '', buildMs: version.buildMs }
  }

  async calls(authority: AppAuthority, idOrSlug: string, limit = 100, filter: AppCallFilter = {}): Promise<AppCallView[]> {
    const app = await this.app(authority, idOrSlug)
    return (await listCalls(app.id, limit, filter)).map(callView)
  }

  async callRead(authority: AppAuthority, idOrSlug: string, callId: string): Promise<AppCallDetail | null> {
    const app = await this.app(authority, idOrSlug)
    const call = await loadCall(app.id, callId)
    return call ? callDetail(call) : null
  }

  async metrics(authority: AppAuthority, idOrSlug: string): Promise<AppMetrics> {
    return appMetrics((await this.app(authority, idOrSlug)).id)
  }

  async callStats(authority: AppAuthority, idOrSlug: string, filter: AppCallFilter = {}): Promise<AppCallStats> {
    return appCallStats((await this.app(authority, idOrSlug)).id, filter)
  }

  async files(authority: AppAuthority, idOrSlug: string): Promise<AppFileView[]> {
    return this.deps.files.list((await this.app(authority, idOrSlug)).id)
  }

  async fileRemove(authority: AppAuthority, idOrSlug: string, fileId: string): Promise<AppFileView[]> {
    const app = await this.app(authority, idOrSlug)
    await this.deps.files.remove(app.id, fileId)
    return this.deps.files.list(app.id)
  }

  async checkout(authority: AppAuthority, idOrSlug: string, folder: string, from: { version?: number; revision?: string } = {}): Promise<{ app: AppRecord; revision: string; files: number }> {
    const app = await this.app(authority, idOrSlug)
    let revision: string | null = from.revision ?? app.latestRevision
    if (from.version !== undefined) {
      const version = await loadVersion(app.id, from.version)
      if (!version) throw new Error(`This app has no version ${from.version}.`)
      revision = version.sourceCommit
    }
    if (!revision || !(await this.deps.repositories.hasRevision(app.repository, revision))) throw new Error('This app has no such revision.')
    const files = await this.deps.repositories.checkout(app.repository, revision, folder)
    await writeProjectOrigin(folder, { app: app.slug, revision })
    return { app, revision, files }
  }

  async running(authority: AppAuthority): Promise<{ app: AppRecord; descriptor: AppDescriptor }[]> {
    if (!mayUseApps(authority.principal)) return []
    const running: { app: AppRecord; descriptor: AppDescriptor }[] = []
    for (const app of await listApps(recordScopeOf(authority.principal))) {
      const version = app.stopped || !app.agentAccess ? null : await this.activeVersion(app)
      if (version) running.push({ app, descriptor: version.descriptor })
    }
    return running
  }

  async record(authority: AppAuthority, idOrSlug: string): Promise<AppRecord> {
    return this.app(authority, idOrSlug)
  }

  async hostRecord(appId: string): Promise<AppRecord | null> {
    return loadApp(ANY_ORGANIZATION, appId)
  }

  async runnable(appId: string, versionNumber: number | null = null): Promise<AppRunnableLookup> {
    const app = await loadApp(ANY_ORGANIZATION, appId)
    if (!app || app.stopped) return { kind: 'waiting' }
    if (versionNumber !== null) {
      const version = await loadVersion(app.id, versionNumber)
      if (!version || !version.buildCommit || !version.hasBackend) return { kind: 'missing', version: versionNumber }
      const build = await this.build(app, version)
      if (build.backend === null) return { kind: 'missing', version: versionNumber }
      return { kind: 'ready', target: { app, version, run: await this.run(app, version, build) } }
    }
    const version = await this.activeVersion(app)
    return version?.hasBackend ? { kind: 'ready', target: { app, version, run: await this.run(app, version) } } : { kind: 'waiting' }
  }


  async save(authority: AppAuthority, input: AppSaveInput): Promise<AppSaveResult> {
    assertMayUse(authority.principal)
    const source = await readProjectSource(input.project)
    const hasLayer = source.some((file) => file.path === 'index.ts') && source.some((file) => file.path === 'sdk/effect.ts')
    if (!hasLayer && !source.some((file) => file.path === 'app.ts' || file.path === 'app.js')) throw new AppProjectError('This folder needs an index.ts app Layer and its SDK, or an app.ts next to package.json.')
    const icon = source.find((file) => file.path === APP_ICON_FILE)
    if (icon) checkAppIcon(icon.bytes)
    const { existing, expected } = await this.saveTarget(authority, input)
    const now = Date.now()
    const app = existing ?? await this.create(authority, input.name?.trim() || declaredName(source) || basename(input.project), input, now)
    const saved = await this.deps.repositories.saveRevision(app.repository, { source, message: input.message?.trim() || (existing ? 'Change the app' : 'First revision'), at: now, expected }).catch(async (error) => {
      if (!existing) {
        await deleteApp(app.id)
        await this.deps.repositories.remove(app.repository)
      }
      if (!(error instanceof AppRevisionConflict)) throw error
      throw new AppProjectError(`The app ${app.slug} has a newer revision (${short(error.newest ?? app.latestRevision)}) than the one this project came from (${short(expected)}). Another session saved it. Check the app out into a new folder with checkout_app, make your change there, and save that folder.`)
    })
    await saveApp({ ...app, latestRevision: saved.commit, updatedAt: now })
    await writeProjectOrigin(input.project, { app: app.slug, revision: saved.commit })
    log.info('app_saved', { appId: app.id, revision: saved.commit })
    const summary = await appSummaryOf(await this.reload(app.id))
    emitAppsChanged({ kind: 'saved', app: summary })
    return { app: summary, revision: saved.commit, created: existing === null, removed: saved.removed }
  }

  private async saveTarget(authority: AppAuthority, input: AppSaveInput): Promise<{ existing: AppRecord | null; expected: string | null }> {
    const origin = await readProjectOrigin(input.project)
    const named = input.app ?? origin?.app
    if (!named) return { existing: null, expected: null }
    const existing = await loadApp(recordScopeOf(authority.principal), named)
    if (!existing) {
      throw new AppProjectError(input.app
        ? `This host has no app named ${input.app}. Leave out \`app\` to make a new app.`
        : `This project is the app ${named}, which is not on this host. Delete .solus/app.json to save it as a new app.`)
    }
    if (!origin) {
      throw new AppProjectError(`This folder was not checked out from ${existing.slug}, so a save from it would replace the app's source. Check the app out into a new folder with checkout_app, make the change there, and save that folder.`)
    }
    if (origin.app !== existing.slug) {
      throw new AppProjectError(`This project is the app ${origin.app}, not ${existing.slug}. To change ${existing.slug}, check it out into a new folder with checkout_app.`)
    }
    return { existing, expected: origin.revision }
  }

  async deploy(authority: AppAuthority, input: AppDeployInput): Promise<AppDeployResult> {
    const app = await this.app(authority, input.app)
    const revision = input.revision ?? app.latestRevision
    if (!revision || !(await this.deps.repositories.hasRevision(app.repository, revision))) throw new Error(input.revision ? 'This app has no such revision.' : 'This app has no revision. Save it first.')
    if ((await listVersions(app.id)).some((version) => version.state === 'building')) throw new Error('A build of this app is in progress. Wait for it to end.')
    const now = Date.now()
    const number = (await latestVersionNumber(app.id) ?? 0) + 1
    const message = (await this.deps.repositories.revisions(app.repository)).find((entry) => entry.commit === revision)?.message ?? ''
    const version: AppVersionRecord = {
      appId: app.id, number, sourceCommit: revision, buildCommit: '', descriptor: appDescriptorSchema.parse({ solusApp: APP_PROTOCOL, name: app.name }), hasBackend: false, hasUi: false, iconHash: null,
      state: 'building', error: null, buildLog: null, buildMs: null, message, createdBy: input.createdBy, createdAt: now, activations: [],
    }
    await insertVersion(version)
    await this.announce(app.id)
    const failed = async (error: string, buildLog: string | null, buildMs: number | null): Promise<AppDeployResult> => {
      await failVersion(app.id, number, error, buildLog === null ? null : { log: buildLog, ms: buildMs })
      log.warn('app_version_failed', { appId: app.id, version: number, error })
      return { app: await this.announce(app.id), version: number, active: false, error, buildLog, permissionsNotice: null, secretsMissing: [] }
    }
    let built
    try {
      built = await this.deps.builder.buildRevision(app.id, async (folder) => {
        await this.deps.repositories.checkout(app.repository, revision, folder)
      })
    } catch (error) {
      if (error instanceof AppBuildError) return failed(error.message, error.log, error.ms)
      return failed(error instanceof Error ? error.message : String(error), null, null)
    }
    const { build } = built
    const trigger = build.descriptor.schedules.map(scheduleTriggerProblem).find((problem) => problem !== null)
    if (trigger) return failed(trigger, built.log, built.ms)
    version.buildCommit = await this.deps.repositories.commitBuild(app.repository, { number, revision, files: buildFiles(build), at: now })
    Object.assign(version, { descriptor: build.descriptor, hasBackend: build.backend !== null, hasUi: build.ui !== null, iconHash: build.icon === null ? null : appIconHash(build.icon), buildLog: built.log, buildMs: built.ms })
    await saveVersionBuild(version)
    this.builds.set(app.id, { version: number, backend: build.backend, migrations: build.migrations, ui: build.ui, menuBar: build.menuBar })
    const error = await this.makeActive(app, version, input.createdBy)
    if (error) {
      this.builds.delete(app.id)
      return failed(error, null, null)
    }
    log.info('app_deployed', { appId: app.id, version: number, sessionId: input.sessionId ?? null })
    const summary = await appSummaryOf(await this.reload(app.id))
    emitAppsChanged(input.sessionId ? { kind: 'saved', app: summary, deployedBySessionId: input.sessionId } : { kind: 'saved', app: summary })
    const secrets = readAppSecretBindings(app.id)
    return {
      app: summary,
      version: number,
      active: true,
      error: null,
      buildLog: null,
      permissionsNotice: describeAppPermissions(build.descriptor.permissions, build.backend !== null),
      secretsMissing: build.descriptor.secrets.filter((secret) => !secrets[secret.name]).map((secret) => secret.name),
    }
  }

  async activate(authority: AppAuthority, idOrSlug: string, number: number): Promise<AppState> {
    const app = await this.app(authority, idOrSlug)
    const version = await loadVersion(app.id, number)
    if (!version) throw new Error(`This app has no version ${number}.`)
    if (!version.buildCommit) throw new Error(`Version ${number} has no build: its build failed. Deploy its revision again.`)
    this.builds.delete(app.id)
    const { user } = authority.actor
    const error = await this.makeActive(app, version, user ? { kind: 'user', user } : hostAttribution())
    if (error) throw new Error(`Version ${number} did not start: ${error}`)
    return this.changed(app.id, authority)
  }

  async stop(authority: AppAuthority, idOrSlug: string): Promise<AppState> {
    const app = await this.app(authority, idOrSlug)
    await saveApp({ ...app, stopped: true, updatedAt: Date.now() })
    this.deps.runners.stop(app.id, 'This app is stopped.')
    return this.changed(app.id, authority)
  }

  async start(authority: AppAuthority, idOrSlug: string): Promise<AppState> {
    const app = await this.app(authority, idOrSlug)
    await saveApp({ ...app, stopped: false, updatedAt: Date.now() })
    await this.workflows?.resume(app.id)
    return this.changed(app.id, authority)
  }

  async setAgentAccess(authority: AppAuthority, idOrSlug: string, enabled: boolean): Promise<AppState> {
    const app = await this.app(authority, idOrSlug)
    await saveApp({ ...app, agentAccess: enabled, updatedAt: Date.now() })
    return this.changed(app.id, authority)
  }

  async setOperationAgentSetting(authority: AppAuthority, idOrSlug: string, operation: string, setting: AppOperationAgentSetting | null): Promise<AppState> {
    const app = await this.app(authority, idOrSlug)
    const operationAgentSettings = { ...app.operationAgentSettings }
    if (setting === null) delete operationAgentSettings[operation]
    else {
      const version = await this.activeVersion(app)
      if (!version?.descriptor.operations.some((declared) => declared.name === operation)) throw new Error(`The active version of this app has no operation ${operation}.`)
      operationAgentSettings[operation] = setting
    }
    await saveApp({ ...app, operationAgentSettings, updatedAt: Date.now() })
    return this.changed(app.id, authority)
  }

  async update(authority: AppAuthority, idOrSlug: string, patch: AppUpdate): Promise<AppState> {
    const app = await this.app(authority, idOrSlug)
    const customName = patch.name === undefined ? app.customName : ownerText(patch.name, app.name)
    const customDescription = patch.description === undefined ? app.customDescription : ownerText(patch.description, app.description)
    const colorHue = patch.colorHue === undefined ? app.colorHue : patch.colorHue
    await saveApp({ ...app, customName, customDescription, colorHue, updatedAt: Date.now() })
    return this.changed(app.id, authority)
  }

  async delete(authority: AppAuthority, idOrSlug: string): Promise<AppDeletion> {
    const app = await this.app(authority, idOrSlug)
    this.deps.runners.stop(app.id, 'This app was deleted.')
    for (const part of this.lifecycle) await part.removed(app).catch((error) => log.warn('app_cleanup_failed', { appId: app.id, error: error instanceof Error ? error.message : String(error) }))
    const deleted = await deleteApp(app.id)
    this.builds.delete(app.id)
    clearTimeout(this.summaryTimers.get(app.id))
    this.summaryTimers.delete(app.id)
    forgetCallCounts(app.id)
    removeAppSecrets(app.id)
    await this.deps.storage.remove(app.id)
    await this.deps.builder.remove(app.id).catch(() => {})
    await this.deps.repositories.remove(app.repository)
    const projectRemoval = deleted && app.project !== null ? await removeProjectFolder(app.project, app.slug).catch((error) => {
      log.warn('app_project_folder_not_removed', { appId: app.id, error: error instanceof Error ? error.message : String(error) })
      return 'failed' as const
    }) : null
    if (deleted) {
      emitAppsChanged({ kind: 'deleted', appId: app.id })
      log.info('app_deleted', { appId: app.id, projectRemoval })
    }
    return { deleted, project: app.project, projectRemoval }
  }

  async secretSet(authority: AppAuthority, idOrSlug: string, name: string, value: string | null, item?: { id: string; field: string }): Promise<AppState> {
    const app = await this.app(authority, idOrSlug)
    const declared = (await this.activeVersion(app))?.descriptor.secrets.some((secret) => secret.name === name)
    if (!declared && (value !== null || item)) throw new Error(`This app declares no secret named ${name}.`)
    if (item) {
      const found = await vault().item(item.id)
      if (!found) throw new Error('This item is not in the vault.')
      if (!found.fieldNames.some((field) => field === item.field)) throw new Error(`${found.name} has no field named ${item.field}.`)
      writeAppSecret(app.id, name, { item: item.id, field: item.field })
      log.info('app_secret_bound', { appId: app.id, secret: name, itemId: item.id })
    } else {
      writeAppSecret(app.id, name, value === null ? null : { value })
    }
    return this.changed(app.id, authority)
  }

  async configSet(authority: AppAuthority, idOrSlug: string, name: string, value: AppConfigValue | null): Promise<AppState> {
    const app = await this.app(authority, idOrSlug)
    const field = (await this.activeVersion(app))?.descriptor.config.find((declared) => declared.name === name)
    if (!field && value !== null) throw new Error(`This app has no config field named ${name}.`)
    const problem = field && value !== null ? appConfigValueProblem(field, value) : null
    if (problem) throw new Error(problem)
    await this.deps.storage.setConfig(app.id, name, value)
    log.info('app_config_set', { appId: app.id, name, reset: value === null })
    emitAppDataChanged(app.id)
    return this.changed(app.id, authority)
  }


  async call(authority: AppAuthority, idOrSlug: string, name: string, argumentsJson: string, identity: AppUiIdentity = uiIdentityOf(authority)): Promise<string> {
    const app = await this.app(authority, idOrSlug)
    const target = parseAppCallName(name)
    if (!target) throw new Error(`This app cannot call ${name}.`)
    if (target.kind === 'client' || target.kind === 'desktop') throw new Error(`${name} is answered by the client that shows the app, not by its host.`)
    const input = inputSchema.parse(JSON.parse(argumentsJson))
    let value: StoredValue
    if (target.kind === 'storage') value = await this.runStorage(app.id, target.operation, input)
    else if (target.kind === 'config') value = await this.configOf(app.id, (await this.activeVersion(app))?.descriptor ?? null)
    else if (target.kind === 'files') value = await this.deps.files.call(app.id, target.operation, input, 'ui')
    else if (target.kind === 'models') value = await this.requireModelCalls().uiCall(app, target.operation, input)
    else if (target.kind === 'operation') value = await this.runOperation(app, target.name, input, { kind: 'ui', ...identity }, authority)
    else if (this.deps.remoteTools) value = await this.deps.remoteTools.call({ slug: target.slug, tool: target.tool, input })
    else value = await this.integrationCalls.call(app, await this.requireActiveVersion(app), target.slug, target.tool, input, authority)
    return JSON.stringify({ value })
  }

  async callOperation(appId: string, operation: string, input: StoredValue, caller: AppCaller, authority: AppAuthority | null, version?: AppVersionRecord): Promise<StoredValue> {
    const app = authority ? await this.app(authority, appId) : await this.reload(appId)
    return this.runOperation(app, operation, input, caller, authority, version)
  }

  async hostRequest(app: AppRecord, version: AppVersionRecord, method: string, input: StoredValue, caller: AppCaller, authority: AppAuthority | null = null): Promise<StoredValue> {
    switch (method) {
      case 'tool': {
        const request = toolRequestSchema.parse(input)
        if (this.deps.remoteTools) return this.deps.remoteTools.call({ slug: request.slug, tool: request.tool, input: inputSchema.parse(request.input) })
        return this.integrationCalls.call(app, version, request.slug, request.tool, inputSchema.parse(request.input), authority)
      }
      case 'files.list':
        return (await this.deps.files.list(app.id)).map((file) => ({ ...file }))
      case 'files.get': {
        const file = await this.deps.files.get(app.id, fileIdSchema.parse(input).id)
        return file ? { ...file } : null
      }
      case 'files.add':
        return { ...(await this.deps.files.add(app.id, input, caller.kind)) }
      case 'files.remove':
        await this.deps.files.remove(app.id, fileIdSchema.parse(input).id)
        return null
      case 'workflows.start': {
        const request = workflowStartSchema.parse(input)
        return { ...(await this.requireWorkflows().startRun(app, version, request.workflow, request.input, request.key, caller)) }
      }
      case 'workflows.get': {
        const run = await this.requireWorkflows().getRun(app, workflowRunSchema.parse(input).runId)
        return run ? { ...run } : null
      }
      case 'workflows.list':
        return (await this.requireWorkflows().listRunFaces(app, workflowListSchema.parse(input))).map((run) => ({ ...run }))
      case 'workflows.terminate':
        return { ...(await this.requireWorkflows().terminateRun(app, workflowRunSchema.parse(input).runId)) }
      default:
        if (method.startsWith('models.')) return this.requireModelCalls().hostRequest(app, version.descriptor, await this.configOf(app.id, version.descriptor), method, input, caller)
        throw new Error(`The host does not answer ${method} here.`)
    }
  }

  async signalsEmitted(app: AppRecord, descriptor: AppDescriptor, signals: readonly AppArrivedSignal[], runId: string): Promise<void> {
    await this.signals?.emitted(app, descriptor, signals, { callId: null, runId })
  }

  runsChanged(appId: string): void {
    void this.announce(appId).catch(() => {})
  }

  async previewHost(authority: AppAuthority, build: AppBuild, scratch: { appFolder: string; filesDir: string }): Promise<{ host: AppPreviewHost; dispose(): void }> {
    assertMayUse(authority.principal)
    const previewId = `preview-${randomUUID()}`
    const written = new Map<string, AppPreviewValue>()
    const backend = build.backend
    const run: AppRun | null = backend === null ? null : {
      appId: previewId, signature: 'preview', code: backend, protocol: build.descriptor.solusApp, permissions: build.descriptor.permissions, ...scratch,
      secrets: {}, config: resolveAppConfig(build.descriptor.config, {}), migrations: build.migrations, operations: operationKinds(build.descriptor), workflows: build.descriptor.workflows.map((workflow) => workflow.name),
    }
    const refuse = (what: string) => Promise.reject(new Error(`A preview does not ${what}.`))
    const callPreviewTool = (slug: string, tool: string, input: CallInput): Promise<StoredValue> => {
      if (this.deps.remoteTools) return refuse('call an integration')
      return this.integrationCalls.callReadOnly(build.descriptor, slug, tool, input, authority)
    }
    const host: AppRunnerHost = {
      log: () => {},
      span: () => {},
      request: (method, request) => {
        if (method === 'tool') {
          const parsed = toolRequestSchema.parse(request)
          return callPreviewTool(parsed.slug, parsed.tool, inputSchema.parse(parsed.input))
        }
        return refuse(method.startsWith('files.') ? 'keep an app file' : method.startsWith('models.') ? 'call a model' : 'start a workflow')
      },
    }
    const call = async (name: string, input: AppPreviewArguments): Promise<AppPreviewValue> => {
      const target = parseAppCallName(name)
      if (target?.kind === 'storage') {
        if (target.operation === 'set') written.set(storageSetSchema.parse(input).key, storageSetSchema.parse(input).value)
        if (target.operation === 'delete') written.delete(storageKeySchema.parse(input).key)
        if (target.operation === 'keys') return [...written.keys()]
        return target.operation === 'get' ? written.get(storageKeySchema.parse(input).key) ?? null : null
      }
      if (target?.kind === 'files') return target.operation === 'list' ? [] : refuse('keep an app file')
      if (target?.kind === 'client') return null
      if (target?.kind === 'config') return resolveAppConfig(build.descriptor.config, {})
      if (target?.kind === 'operation') {
        if (!run) throw new Error('This app has no backend.')
        return (await this.deps.runners.call(run, { name: target.name, input, caller: { kind: 'ui' }, host })).value
      }
      if (target?.kind === 'tool') return callPreviewTool(target.slug, target.tool, inputSchema.parse(input))
      throw new Error(previewRefusal(name, target))
    }
    return { host: { network: build.descriptor.permissions.network, call }, dispose: () => this.deps.runners.stop(previewId) }
  }


  private async app(authority: AppAuthority, idOrSlug: string): Promise<AppRecord> {
    assertMayUse(authority.principal)
    const app = await loadApp(recordScopeOf(authority.principal), idOrSlug)
    if (!app) throw new Error(APP_UNAVAILABLE)
    return app
  }

  private async reload(appId: string): Promise<AppRecord> {
    const app = await loadApp(ANY_ORGANIZATION, appId)
    if (!app) throw new Error(APP_UNAVAILABLE)
    return app
  }

  private requireWorkflows(): AppWorkflowControls {
    if (!this.workflows) throw new Error('This host does not run workflows.')
    return this.workflows
  }

  private requireModelCalls(): AppModelCallsPart {
    if (!this.modelCalls) throw new Error('This host does not run model calls.')
    return this.modelCalls
  }

  private async activeVersion(app: AppRecord): Promise<AppVersionRecord | null> {
    return app.activeVersion === null ? null : loadVersion(app.id, app.activeVersion)
  }

  private async requireActiveVersion(app: AppRecord): Promise<AppVersionRecord> {
    const version = await this.activeVersion(app)
    if (!version) throw new Error('This app has no version that runs. Deploy it.')
    return version
  }

  private async create(authority: AppAuthority, name: string, input: AppSaveInput, now: number): Promise<AppRecord> {
    const id = randomUUID()
    const organizationId = organizationForNew(authority.principal)
    const ownerKey = ownerKeyOf(authority.actor) ?? hostUserKey()
    const record: AppRecord = {
      id, organizationId, ownerKey,
      slug: await this.freeSlug(appSlugOf(name), recordScopeOf(authority.principal), ownerKey),
      name: name.slice(0, 80), description: '', customName: null, customDescription: null, colorHue: null, activeVersion: null, stopped: false, agentAccess: true, operationAgentSettings: {},
      repository: this.deps.repositories.nameFor(organizationId, id), latestRevision: null, project: input.project, createdBy: input.createdBy,
      webhookIds: {}, createdAt: now, updatedAt: now,
    }
    await insertApp(record)
    return record
  }

  private async freeSlug(wanted: string, scope: RecordScope, ownerKey: string): Promise<string> {
    const taken = async (slug: string) => isConnectionProvider(slug) || await slugIsTaken(slug) || this.deps.integrations.getBySlug(slug, scope, ownerKey) !== null
    if (!(await taken(wanted))) return wanted
    for (let suffix = 2; suffix < 1000; suffix += 1) {
      const slug = `${wanted.slice(0, 44)}-${suffix}`
      if (!(await taken(slug))) return slug
    }
    throw new Error(`This host has too many apps named ${wanted}.`)
  }

  private async makeActive(app: AppRecord, version: AppVersionRecord, by: Attribution): Promise<string | null> {
    try {
      if (version.hasBackend) await this.deps.runners.start(await this.run(app, version))
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error)
      await failVersion(app.id, version.number, reason)
      return reason
    }
    this.deps.runners.stopIdle(app.id, version.hasBackend ? version.number : undefined, 'The app changed. Call it again.')
    const current = await this.reload(app.id)
    await activateVersion({ ...current, name: version.descriptor.name, description: version.descriptor.description, updatedAt: Date.now() }, version.number, by)
    const active = await this.reload(app.id)
    for (const part of this.lifecycle) await part.activated(active, version.descriptor).catch((error) => log.warn('app_lifecycle_failed', { appId: app.id, error: error instanceof Error ? error.message : String(error) }))
    return null
  }

  async published(authority: AppAuthority, idOrSlug: string, versionNumber?: number): Promise<{ app: AppRecord; push: AppVersionPush; secrets: AppSecretValues }> {
    const app = await this.app(authority, idOrSlug)
    const version = versionNumber === undefined ? await this.requireActiveVersion(app) : await loadVersion(app.id, versionNumber)
    if (!version) throw new Error(`This app has no version ${versionNumber}.`)
    const build = await this.build(app, version)
    const ui = version.hasUi ? (await this.deps.repositories.readFile(app.repository, version.buildCommit, UI_FILE))?.toString('utf8') ?? null : null
    return {
      app,
      secrets: await resolveAppSecrets(app.id, version.descriptor.secrets.map((secret) => secret.name)),
      push: {
        app: { id: app.id, slug: app.slug },
        number: version.number,
        sourceCommit: version.sourceCommit,
        message: version.message,
        build: { descriptor: version.descriptor, backend: build.backend, ui, migrations: build.migrations },
        config: await this.configOf(app.id, version.descriptor),
      },
    }
  }

  private async build(app: AppRecord, version: AppVersionRecord): Promise<LoadedBuild> {
    const kept = this.builds.get(app.id)
    if (kept?.version === version.number) return kept
    const { repositories } = this.deps
    const backend = version.hasBackend ? (await repositories.readFile(app.repository, version.buildCommit, BACKEND_FILE))?.toString('utf8') ?? null : null
    const names = (await repositories.listFiles(app.repository, version.buildCommit, MIGRATIONS_FOLDER)).sort()
    const migrations: AppMigration[] = []
    for (const path of names) {
      const sql = await repositories.readFile(app.repository, version.buildCommit, path)
      if (sql) migrations.push({ name: path.slice(MIGRATIONS_FOLDER.length + 1), sql: sql.toString('utf8') })
    }
    const build: LoadedBuild = { version: version.number, backend, migrations, ui: undefined, menuBar: undefined }
    if (app.activeVersion === null || version.number === app.activeVersion) this.builds.set(app.id, build)
    return build
  }

  private async run(app: AppRecord, version: AppVersionRecord, loadedBuild?: LoadedBuild): Promise<AppRun> {
    const build = loadedBuild ?? await this.build(app, version)
    if (build.backend === null) throw new Error('This app has no backend.')
    // A bound item is read now: a changed item changes the signature, so the app reloads (docs/plans/password-vault.md §7.1).
    const declared = await resolveAppSecrets(app.id, version.descriptor.secrets.map((secret) => secret.name))
    const config = await this.configOf(app.id, version.descriptor)
    return {
      appId: app.id,
      version: version.number,
      signature: `${version.number}:${createHash('sha256').update(JSON.stringify([declared, config])).digest('hex').slice(0, 16)}`,
      code: build.backend,
      protocol: version.descriptor.solusApp,
      permissions: version.descriptor.permissions,
      ...(await this.deps.storage.folders(app.id)),
      secrets: declared,
      config,
      migrations: build.migrations,
      operations: operationKinds(version.descriptor),
      workflows: version.descriptor.workflows.map((workflow) => workflow.name),
    }
  }

  private async runOperation(app: AppRecord, operation: string, input: StoredValue, caller: AppCaller, authority: AppAuthority | null, pinnedVersion?: AppVersionRecord): Promise<StoredValue> {
    if (app.stopped) throw new Error('This app is stopped. Start it on its Manage page.')
    const version = pinnedVersion ?? await this.requireActiveVersion(app)
    const declared = version.descriptor.operations.find((entry) => entry.name === operation)
    if (!declared) throw new Error(`This app has no operation named ${operation}.`)
    const recording = await beginCall({ app, version: version.number, operation, operationKind: declared.kind, caller, input, runId: caller.kind === 'workflow' ? caller.runId : null })
    try {
      const result = await this.deps.runners.call(await this.run(app, version), {
        name: operation,
        input,
        caller,
        timeoutMs: declared.timeoutSeconds === undefined ? undefined : declared.timeoutSeconds * 1000,
        host: { log: recording.log, span: recording.span, request: (method, request) => this.hostRequest(app, version, method, request, caller, authority) },
      })
      await recording.succeeded(result.value)
      this.summarySoon(app.id)
      if (result.changed) emitAppDataChanged(app.id)
      await this.signals?.emitted(app, version.descriptor, result.signals, { callId: recording.id, runId: caller.kind === 'workflow' ? caller.runId : null })
      return result.value
    } catch (error) {
      await recording.failed(error instanceof Error ? error : new Error(String(error)))
      this.summarySoon(app.id)
      if (error instanceof AppOperationError && error.changed) emitAppDataChanged(app.id)
      throw error
    }
  }

  private async configOf(appId: string, descriptor: AppDescriptor | null): Promise<{ [name: string]: AppConfigValue }> {
    return descriptor ? resolveAppConfig(descriptor.config, await this.deps.storage.config(appId)) : {}
  }

  private async runStorage(appId: string, operation: AppStorageOperation, input: CallInput): Promise<StoredValue> {
    const { storage } = this.deps
    switch (operation) {
      case 'get':
        return storage.get(appId, storageKeySchema.parse(input).key)
      case 'keys':
        return storage.keys(appId)
      case 'set': {
        const { key, value } = storageSetSchema.parse(input)
        await storage.set(appId, key, value)
        return null
      }
      case 'delete':
        await storage.delete(appId, storageKeySchema.parse(input).key)
        return null
    }
  }

  private async changed(appId: string, authority: AppAuthority): Promise<AppState> {
    const app = await this.reload(appId)
    const state = await this.state(app, authority)
    emitAppsChanged({ kind: 'saved', app: state.app })
    return state
  }

  private summarySoon(appId: string): void {
    if (this.summaryTimers.has(appId)) return
    const timer = setTimeout(() => {
      this.summaryTimers.delete(appId)
      void this.announce(appId).catch(() => {})
    }, SUMMARY_AFTER_CALL_MS)
    timer.unref?.()
    this.summaryTimers.set(appId, timer)
  }

  private async announce(appId: string): Promise<AppSummary> {
    const summary = await appSummaryOf(await this.reload(appId))
    emitAppsChanged({ kind: 'saved', app: summary })
    return summary
  }

  private async state(app: AppRecord, authority: AppAuthority): Promise<AppState> {
    const version = await this.activeVersion(app)
    const secrets = readAppSecretBindings(app.id)
    const config = await this.configOf(app.id, version?.descriptor ?? null)
    return {
      app: await appSummaryOf(app),
      descriptor: version?.descriptor ?? null,
      operationAgentSettings: app.operationAgentSettings,
      roles: version ? await this.integrationCalls.roles(app, version.descriptor, authority) : [],
      secrets: await Promise.all((version?.descriptor.secrets ?? []).map(async (secret) => ({ ...secret, isSet: Boolean(secrets[secret.name]), item: await boundItemOf(secrets[secret.name]) }))),
      config: (version?.descriptor.config ?? []).map((field) => ({ ...field, value: config[field.name] ?? field.default, isDefault: config[field.name] === field.default })),
      network: version?.descriptor.permissions.network ?? [],
      permissionsNotice: version ? describeAppPermissions(version.descriptor.permissions, version.hasBackend) : null,
      runtime: this.deps.runners.status(app.id),
      repositoryPath: this.deps.repositories.path(app.repository),
    }
  }

}

function operationKinds(descriptor: AppDescriptor): AppRun['operations'] {
  return descriptor.operations.map(({ name, kind }) => ({ name, kind }))
}

export function mayUseApps(principal: Principal): boolean {
  return principal.kind === 'system' || isHostOwner(principal)
}

function assertMayUse(principal: Principal): void {
  if (!mayUseApps(principal)) throw new Error('Only the owner of this host can use its apps.')
}

/** The vault item a secret is bound to, as the Manage page shows it: name and kind, never a value. */
async function boundItemOf(binding: AppSecretBinding | undefined): Promise<AppSecretState['item']> {
  if (!binding || !('item' in binding)) return null
  const item = await vault().item(binding.item)
  return item ? { id: item.id, name: item.name, kind: item.kind, field: binding.field } : null
}
