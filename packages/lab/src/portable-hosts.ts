import { Database } from 'bun:sqlite'
import { join } from 'node:path'
import { z } from 'zod'
import type { IpcContext, SessionCtx, SettingsCtx, StatusBarCtx } from '@solus/contracts/types'
import type { CloudScenarioContext } from './cloud-mode'
import { directory, localRpc, ownedRegisteredHost } from './cloud-fixtures'
import { projectFixture } from './project-fixture'

/** The prompt context of a portable session on `cwd`. */
export function promptContext(sessionId: string, cwd: string, threadId: string | null = null, forked = false): IpcContext {
  const session: Partial<SessionCtx> = { sessionId, provider: 'claude-code', agentSessionId: threadId, status: 'idle', workingDirectory: cwd, projectPath: cwd,
    gitContext: null, worktreeBaseBranch: null, contextWindow: null, permissionMode: 'full-access',
    preferredModel: null, reasoningEffort: 'medium', fastMode: false, readOnlyReason: null, organizationId: undefined, forked }
  const settings: Partial<SettingsCtx> = { activeAgent: 'claude-code', executionPreferences: { rateLimitBehavior: 'queue' } }
  const statusBar: Partial<StatusBarCtx> = { model: 'mock-model', reasoningEffort: 'medium', fastMode: false }
  // SAFETY: these are the prompt fields read by the host; the Lab follows the existing cloud prompt fixture.
  return { session, settings, statusBar } as IpcContext
}

const apiRowSchema = z.object({ head: z.string().nullable(), synced_turn: z.number(), last_run_host_id: z.string().nullable() })
const localRowSchema = z.object({ repository: z.string(), head: z.string().nullable(), turn_count: z.number() })

/**
 * Two of alice's hosts that know each other, each with a clone of one project, and
 * read-only views of the session storage of both hosts and of the Solus API. The
 * portable session scenarios start here.
 */
export async function introducedHosts(ctx: CloudScenarioContext) {
  const project = projectFixture()
  ctx.defer('the project fixture is removed', async () => project.stop())
  const a = await ownedRegisteredHost(ctx)
  const b = await ownedRegisteredHost(ctx)
  const hosts = await directory(ctx.stack, a.alice)
  const aInstallation = hosts.find(host => host.hostId === a.hostId)!.installationId
  const bInstallation = hosts.find(host => host.hostId === b.hostId)!.installationId
  const fromA = await localRpc(a.host, a.alice.persona, 'hostIntroductionIssue', { installationId: bInstallation, label: 'host B' })
  const fromB = await localRpc(b.host, b.alice.persona, 'hostIntroductionIssue', { installationId: aInstallation, label: 'host A' })
  await localRpc(a.host, a.alice.persona, 'hostIntroductionAccept', { introduction: fromB, grantedDeviceId: fromA.deviceId })
  await localRpc(b.host, b.alice.persona, 'hostIntroductionAccept', { introduction: fromA, grantedDeviceId: fromB.deviceId })
  const api = new Database(join(ctx.stack.solusApi.dataDir, 'solus.db'), { readonly: true })
  const hostA = new Database(join(a.host.dataDir, 'solus.db'), { readonly: true })
  const hostB = new Database(join(b.host.dataDir, 'solus.db'), { readonly: true })
  ctx.defer('the database readers close', async () => { api.close(); hostA.close(); hostB.close() })
  return {
    a, b, hostA, hostB,
    cloneA: project.clone('host-a'),
    cloneB: project.clone('host-b'),
    /** The Solus API's copy of a session's repository; null when it has none. */
    apiRow: (sessionId: string) => apiRowSchema.nullable().parse(api.query('SELECT head, synced_turn, last_run_host_id FROM session_repositories WHERE session_id = ?').get(sessionId)),
    /** A host's own storage of a session; null when it has none. */
    localRow: (db: Database, sessionId: string) => localRowSchema.nullable().parse(db.query('SELECT repository, head, turn_count FROM session_storage WHERE session_id = ?').get(sessionId)),
  }
}
