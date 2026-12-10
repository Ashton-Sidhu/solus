import { serverConnections } from '@solus/client-core/server-connections'
import { LOCAL_SERVER_ID } from '@solus/client-core/known-host'
import { COPIED_FILES_MAX_TOTAL_BYTES, isSessionBusyStatus, type CloneCheckout, type CopiedProjectFile, type DispatchMemberFolder, type DispatchRepository, type GithubDelegatedCredential, type IpcContext, type ProjectIdentity, type RunConfig, type RunLocation, type Session } from '@solus/contracts/types'
import type { SolusAPI } from '@solus/contracts/host-api'
import type { ProjectMemberFolder } from '@solus/contracts/projects'
import { sameHostPath } from '@solus/contracts/host-path'
import { hasSessionStarted } from '../../lib/sessionUtils'
import { projectIdOf, pendingClone, projectHome, refusesProject, runHost, startsWorktree, workingPlace } from '../../contexts/workspace/run-location'

export interface RunOnWorkspace {
  tabOrder: string[]
  sessionFor(tabId: string): Session | undefined
  ctxFor(tabId: string): IpcContext
  apiFor(tabId: string): Pick<SolusAPI, 'unwatchSession' | 'watchSession'>
  refreshStartTarget(tabId: string, path: string | null, worktree: boolean): void | Promise<void>
}

export interface MoveTabToHostOptions {
  workspace: RunOnWorkspace
  tabId: string
  location: RunLocation
}

export function moveTabToHost(opts: MoveTabToHostOptions): { ok: true; refreshStartTarget?: Promise<void> } | { ok: false } {
  const { workspace, tabId, location } = opts
  const session = workspace.sessionFor(tabId)
  if (!session) return { ok: false }

  const previousServerId = runHost(session.run)
  const serverId = runHost({ location })
  const movingHosts = previousServerId !== serverId
  if (movingHosts) {
    void workspace.apiFor(tabId).unwatchSession(session.id).catch(() => {})
  }
  serverConnections.retain(serverId)
  if (serverId !== serverConnections.localServerId()) serverConnections.ensure(serverId)
  session.run.location = location

  if (!movingHosts) return { ok: true }
  if (hasSessionStarted(session) && !session.forked) {
    void workspace.apiFor(tabId).watchSession({ sessionId: session.id }).catch(() => {})
  }
  const refreshed = workspace.refreshStartTarget(tabId, workingPlace(session.run)?.path ?? null, startsWorktree(session.run))
  const refreshStartTarget = refreshed instanceof Promise ? refreshed : undefined
  const stillInUse = workspace.tabOrder.some(
    (id) => id !== tabId && runHost(workspace.sessionFor(id)?.run) === previousServerId,
  )
  if (!stillInUse) {
    serverConnections.unretain(previousServerId)
    serverConnections.release(previousServerId)
  }
  return refreshStartTarget ? { ok: true, refreshStartTarget } : { ok: true }
}

export function isRunOnHostLocked(session: Pick<Session, 'status' | 'outboundPrompts' | 'readOnlyReason'> | undefined): boolean {
  if (!session) return true
  return isSessionBusyStatus(session.status)
    || session.status === 'background'
    || (session.outboundPrompts?.length ?? 0) > 0
    || !!session.readOnlyReason
}

export interface RunOnPickerVisibility {
  connectedRemoteIds: readonly string[]
  localHostId: string | null
  selectedHostId: string | null | undefined
}

export function shouldShowRunOnPicker(input: RunOnPickerVisibility): boolean {
  if (!input.localHostId) return true
  if (input.connectedRemoteIds.some((hostId) => hostId !== input.selectedHostId)) return true
  return !!input.selectedHostId && input.selectedHostId !== input.localHostId
}

export function worktreeBlockedReason(canToggleWorktree: boolean): string | null {
  if (canToggleWorktree) return null
  return 'This checkout has no base branch to create a worktree from.'
}

export function repoKeyForPath(identities: ProjectIdentity[], path: string | null | undefined): string | null {
  if (!path || path === '~') return null
  return identities.find((identity) => identity.path === path)?.repoKey ?? null
}

export function cloneUrlForRepoKey(repoKey: string): string | null {
  const [host, ...repoPath] = repoKey.split('/').filter(Boolean)
  if (!host || repoPath.length < 2) return null
  return `https://${host}/${repoPath.join('/')}.git`
}

export function dispatchRepository(clone: CloneCheckout): DispatchRepository | null {
  const cloneUrl = cloneUrlForRepoKey(clone.repoKey)
  if (!cloneUrl) return null
  const { start } = clone
  if (start.kind === 'worktree') return { cloneUrl, worktreePath: start.path }
  if (start.kind === 'new-worktree') return start.baseBranch ? { cloneUrl, newWorktree: true, baseBranch: start.baseBranch } : { cloneUrl, newWorktree: true }
  return clone.defaultBranch ? { cloneUrl, baseBranch: clone.defaultBranch } : { cloneUrl }
}

export async function syncRepository(
  run: Pick<RunConfig, 'location'>,
  repoKey: string | null,
): Promise<DispatchRepository | undefined> {
  const clone = pendingClone(run)
  const cloneUrl = !clone && repoKey ? cloneUrlForRepoKey(repoKey) : null
  const repository = clone ? dispatchRepository(clone) : cloneUrl ? { cloneUrl } : null
  if (!repository) return undefined
  const [credential, files] = await Promise.all([
    delegatedGithubCredential(runHost(run)),
    copiedProjectFiles(run),
  ])
  if (credential) repository.credential = credential
  if (files.length > 0) repository.files = files
  return repository
}

export async function copiedProjectFiles(
  run: Pick<Session['run'], 'location'>,
  apiFor: (serverId: string) => Pick<SolusAPI, 'readWorktreeIncludedFiles'> = (serverId) => serverConnections.apiFor(serverId),
): Promise<CopiedProjectFile[]> {
  const home = projectHome(run)
  if (!home || home.path === '~') return []
  try {
    return await apiFor(home.serverId).readWorktreeIncludedFiles(home.path)
  } catch (error) {
    console.warn('[Solus] Reading the .worktreeinclude files failed; the clone gets none.', error)
    return []
  }
}

export async function delegatedGithubCredential(
  serverId: string,
  local: Pick<SolusAPI, 'githubExportCredential'> = serverConnections.apiFor(LOCAL_SERVER_ID),
): Promise<GithubDelegatedCredential | undefined> {
  const clientMachineServerId = serverConnections.localServerId()
  if (!clientMachineServerId || clientMachineServerId === serverId) return undefined
  try {
    return await local.githubExportCredential()
  } catch (error) {
    console.warn('[Solus] GitHub credential delegation failed; using the target host credential.', error)
    return undefined
  }
}

export function copiesProject(run: Pick<RunConfig, 'location'>): boolean {
  return !!pendingClone(run) && !!projectIdOf(run) && !refusesProject(run)
}

const COPIED_FILES_MAX_BASE64 = Math.ceil(COPIED_FILES_MAX_TOTAL_BYTES / 3) * 4

export function fitCopiedFiles(groups: readonly CopiedProjectFile[][]): CopiedProjectFile[][] {
  let left = COPIED_FILES_MAX_BASE64
  return groups.map((files) => files.filter((file) => {
    if (file.contentBase64.length > left) return false
    left -= file.contentBase64.length
    return true
  }))
}

export interface DispatchProject {
  workingFiles: CopiedProjectFile[]
  members: DispatchMemberFolder[]
}

export async function dispatchProject(
  run: Pick<RunConfig, 'location'>,
  projectId: string | null,
  workingFiles: CopiedProjectFile[],
  apiFor: (serverId: string) => Pick<SolusAPI, 'projectMemberFolders' | 'readWorktreeIncludedFiles'> = (serverId) => serverConnections.apiFor(serverId),
): Promise<DispatchProject> {
  const home = projectHome(run)
  if (!projectId || !home || home.path === '~') return { workingFiles, members: [] }
  const api = apiFor(home.serverId)
  let members: ProjectMemberFolder[]
  try {
    members = (await api.projectMemberFolders(projectId)).members
  } catch (error) {
    console.warn('[Solus] Reading the project members failed; the clone copies only its own repository.', error)
    return { workingFiles, members: [] }
  }
  const working = members.find((member) => sameHostPath(member.path, home.path))
  const copied = new Set(working?.repositoryKey ? [working.repositoryKey] : [])
  const chosen: { member: ProjectMemberFolder; cloneUrl: string | null }[] = []
  for (const member of members) {
    if (member === working || member.submodule || member.state === 'missing') continue
    const key = member.state === 'git' ? member.repositoryKey : null
    const cloneUrl = key ? cloneUrlForRepoKey(key) : null
    if (key && cloneUrl) {
      if (copied.has(key)) continue
      copied.add(key)
    }
    chosen.push({ member, cloneUrl })
  }
  const memberFiles = await Promise.all(chosen.map(async ({ member, cloneUrl }) => {
    if (!cloneUrl) return []
    try {
      return await api.readWorktreeIncludedFiles(member.path)
    } catch (error) {
      console.warn('[Solus] Reading the .worktreeinclude files of a project member failed; its clone gets none.', error)
      return []
    }
  }))
  const [fittedWorking = [], ...fittedMembers] = fitCopiedFiles([workingFiles, ...memberFiles])
  return {
    workingFiles: fittedWorking,
    members: chosen.map(({ member, cloneUrl }, index): DispatchMemberFolder => {
      if (!cloneUrl) return { name: member.name, repository: null }
      const files = fittedMembers[index] ?? []
      return { name: member.name, repository: files.length > 0 ? { cloneUrl, files } : { cloneUrl } }
    }),
  }
}
