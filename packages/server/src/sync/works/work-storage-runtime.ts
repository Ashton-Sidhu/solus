import { withUserScope } from '../../connection-credentials/acting-scope'
import { join } from 'node:path'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../../db/database'
import { dataDir } from '../../platform/paths'
import { workStorage } from '../../data/works/schema'
import { databaseWorkStorage } from '../../data/works/database-work-storage'
import { installWorkStorage, workStorageProviderSchema } from '../../data/works/work-storage'
import { GitWorkStorage } from '../../data/works/git-work-storage'
import { GitWorkTransport } from './git-work-transport'
import { LocalGitRepositoryProvider } from '../git-storage/local-git-repository-provider'
import { migrateLocalWorkHistory } from './local-work-migration'
import { WorkArchiveWriter } from './work-archive-writer'

export interface WorkStorageEnvironment {
  SOLUS_WORK_STORAGE?: string
  SOLUS_ARTIFACTS_ACCOUNT_ID?: string
  SOLUS_ARTIFACTS_NAMESPACE?: string
  SOLUS_ARTIFACTS_API_TOKEN?: string
}

export const WORK_ARCHIVE_RECOVERY_SWEEP_MS = 5 * 60_000
const INITIAL_SWEEP_DELAY_MS = 2_000
const RETRY_AFTER_ERROR_MS = 10_000
const MIN_RESCHEDULE_MS = 50

export async function startWorkStorage(input: {
  database: () => Db
  cloud: boolean
  flushLive: (workId: string) => Promise<void>
  env?: WorkStorageEnvironment
  recoverySweepMs?: number
  initialSweepDelayMs?: number
  now?: () => number
}): Promise<{ stop: () => Promise<void> }> {
  const env = input.env ?? process.env
  const now = input.now ?? Date.now
  const recoverySweepMs = input.recoverySweepMs ?? WORK_ARCHIVE_RECOVERY_SWEEP_MS
  const initialSweepDelayMs = input.initialSweepDelayMs ?? INITIAL_SWEEP_DELAY_MS
  const provider = workStorageProviderSchema.parse(env.SOLUS_WORK_STORAGE ?? (input.cloud ? 'database' : 'local-git'))
  if (!input.cloud && provider === 'cloudflare-artifacts') throw new Error('Artifacts work storage is configured on the cloud record service, not a local host.')
  const existingCounts = z.object({ provider: z.string(), count: z.coerce.number() }).array().parse(
    await input.database().all(sql`SELECT provider, COUNT(*) AS count FROM ${workStorage} WHERE provider IN ('cloudflare-artifacts', 'local-git') GROUP BY provider`),
  )
  const existingArtifacts = existingCounts.find(row => row.provider === 'cloudflare-artifacts')?.count ?? 0
  const existingLocalGit = existingCounts.find(row => row.provider === 'local-git')?.count ?? 0
  const abort = new AbortController()
  const writers: WorkArchiveWriter[] = []
  let stopped = false
  let running: Promise<void> | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let scheduledAt: number | null = null
  let pendingAt: number | null = null
  const scheduleAt = (targetMs: number) => {
    if (stopped || writers.length === 0) return
    if (running) {
      pendingAt = pendingAt === null ? targetMs : Math.min(pendingAt, targetMs)
      return
    }
    if (scheduledAt !== null && scheduledAt <= targetMs) return
    if (timer) clearTimeout(timer)
    scheduledAt = targetMs
    const delay = Math.max(0, targetMs - now())
    timer = setTimeout(() => {
      timer = null
      scheduledAt = null
      tick()
    }, delay)
    timer.unref()
  }
  let localGit: GitWorkStorage | undefined
  if (!input.cloud || provider === 'local-git' || existingLocalGit > 0) {
    const localTransport = new GitWorkTransport(new LocalGitRepositoryProvider(join(dataDir(), 'works', 'history'), 'work', abort.signal), abort.signal)
    const localWriter = new WorkArchiveWriter(input.database, localTransport, now, input.flushLive, 'local-git')
    localGit = new GitWorkStorage(localTransport, workId => localWriter.drain(workId), now, 'local', 'local-git', scheduleAt)
    writers.push(localWriter)
  }
  let artifacts: GitWorkStorage | undefined
  if (provider === 'cloudflare-artifacts' || existingArtifacts > 0) {
    const { ArtifactsRepositoryProvider } = await import('../git-storage/artifacts-repository-provider')
    const repositories = ArtifactsRepositoryProvider.fromEnvironment(env, 'SOLUS_ARTIFACTS_NAMESPACE', 'Artifacts work storage', abort.signal)
    const scopes = z.object({ storage_scope: z.string().nullable() }).array().parse(await input.database().all(sql`SELECT DISTINCT storage_scope FROM ${workStorage} WHERE provider = 'cloudflare-artifacts'`))
    if (scopes.some(row => row.storage_scope !== repositories.storageScope)) throw new Error('The configured Artifacts account/namespace differs from existing work mappings; migrate explicitly.')
    const transport = new GitWorkTransport(repositories, abort.signal)
    const writer = new WorkArchiveWriter(input.database, transport, now, input.flushLive)
    artifacts = new GitWorkStorage(transport, workId => writer.drain(workId), now, repositories.storageScope, 'cloudflare-artifacts', scheduleAt)
    writers.push(writer)
  }
  const restore = installWorkStorage({ database: databaseWorkStorage, localGit, artifacts, defaultProvider: provider })
  const tick = () => {
    if (stopped || running || writers.length === 0) return
    if (timer) {
      clearTimeout(timer)
      timer = null
    }
    scheduledAt = null
    pendingAt = null
    running = withUserScope(null, async () => {
      let nextAt: number | null = null
      if (!input.cloud && localGit) {
        const migrated = await migrateLocalWorkHistory(input.database, localGit)
        if (migrated >= 5) nextAt = now()
      }
      for (const writer of writers) {
        const writerNext = await writer.runDue()
        if (writerNext !== null) nextAt = nextAt === null ? writerNext : Math.min(nextAt, writerNext)
      }
      return nextAt
    }).then(nextAt => {
      running = null
      if (stopped) return
      let target = now() + recoverySweepMs
      if (nextAt !== null) target = Math.min(target, Math.max(nextAt, now() + MIN_RESCHEDULE_MS))
      if (pendingAt !== null) target = Math.min(target, pendingAt)
      pendingAt = null
      scheduleAt(target)
    }, () => {
      running = null
      if (stopped) return
      const target = pendingAt !== null ? Math.min(now() + RETRY_AFTER_ERROR_MS, pendingAt) : now() + RETRY_AFTER_ERROR_MS
      pendingAt = null
      scheduleAt(target)
    })
  }
  if (writers.length > 0) scheduleAt(now() + initialSweepDelayMs)
  return {
    stop: async () => {
      stopped = true
      if (timer) {
        clearTimeout(timer)
        timer = null
      }
      scheduledAt = null
      abort.abort()
      await running
      await Promise.all(writers.map(writer => writer.idle()))
      restore()
    },
  }
}
