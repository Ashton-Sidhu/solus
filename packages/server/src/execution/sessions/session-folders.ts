import { basename, dirname, join, resolve } from 'node:path'
import type { Project, ProjectMemberFolder, SessionAttachedFolder, SessionFolder, SessionFolderSource, TaskFolder } from '@solus/contracts/projects'
import { projectFolders } from '@solus/client-core/project-folders'
import type { ExecutionPreferences } from '@solus/contracts/settings'
import { hostPathBaseName, sameHostPath } from '@solus/contracts/host-path'
import type { NormalizedEvent, PermissionMode, SessionCtx, SessionRecordUpsert, WatchSessionResult } from '@solus/contracts/types'
import type { Actor } from '../../admission/actor'
import { getHostId } from '../../admission/auth'
import { ANY_ORGANIZATION, organizationForNew } from '../../admission/principal'
import { projectsFor, getProject } from '../../data/projects/projects'
import { assertPathInScope } from '../../data/sessions/guest-path-scope'
import { resolveSessionLineageById } from '../../data/sessions/session-lineage'
import { setSessionRecordFolders, storedSessionFolders } from '../../data/sessions/session-records'
import { getIndexedSession } from '../../db/session-indexer'
import { folderStateOf, membersOf } from '../../files/project-members'
import { findTaskFolderContaining } from '../../git/task-folder-store'
import { sharedGitDirectoryOf } from '../../git/task-folders'
import { readHostList } from '../../host/host-list'
import { createLogger } from '../../logger'
import { isInsideRoot, realPathOf } from '../../paths'
import { resolveHomePath } from '../../platform/paths'
import type { ProjectBlock, ProjectBlockRemoteFolder } from '../agents/runtime-instructions'
import type { SessionFolderGate } from '../agents/session-folder-gate'
import type { SessionRuntime } from '../session-runtime'
import { attachTargetOf, automaticAttachTarget, isInTemporaryPlace, refusalForSolusData, systemTemporaryPlaces } from './attach-target'
import { generateProjectName, resolveProjectNaming } from './project-name'
import { ObservedWrites } from './observed-writes'
import { projectForAttachedFolder, projectOfProjectFolder, containerProjectOf, formationActivity, formationFor, projectFolderOf, renameFormed, type SessionProject } from './session-project-formation'
import { addProjectRoot, requestAttach, type AttachProject, type AttachOutcome, type AttachRequest, type AttachRequestOptions, type AttachState } from './session-folder-attach'

import { NOT_A_FOLDER, taskFolderStandIns, worktreeOfMember } from './task-folder-stand-ins'

export { ATTACH_CHOICE, ATTACH_QUESTION_ID, ATTACH_QUESTION_ID_PREFIX, type AttachAsker, type AttachOutcome, type AttachRequestOptions } from './session-folder-attach'

const log = createLogger('SessionRuntime', 'session-folders.ts')

type NamingPreferences = Pick<ExecutionPreferences, 'codebaseNaming' | 'textGenerationModel'>

export interface SessionWorkingPlace {
  workingDirectory: string
  repositoryRoot?: string | null
}

export interface SessionFoldersTurn extends SessionWorkingPlace {
  projectId?: string | null
  noProject?: boolean
  preferences?: NamingPreferences
  isProjectSettled?: boolean
  actor: Actor
}

type SessionRecordFolders = Pick<SessionRecordUpsert, 'projectId' | 'attachedFolders'>

interface FolderEntry {
  folder: SessionFolder
  realPath: string
  reached: boolean
}

interface SessionFoldersState extends AttachState {
  attached: SessionAttachedFolder[]
  entries: FolderEntry[] | null
  place: SessionWorkingPlace | null
  watched: Set<string>
  published: string
  actor: Actor | null
  noProject: boolean
  turnStarted: boolean
  attachedBeforeTurn: SessionAttachedFolder[]
  preferences: NamingPreferences | undefined
}

function byPath(a: FolderEntry, b: FolderEntry): number {
  return a.folder.path < b.folder.path ? -1 : a.folder.path > b.folder.path ? 1 : 0
}

export class SessionFolders implements SessionFolderGate {
  private readonly sessions = new Map<string, SessionFoldersState>()
  private readonly writes = new ObservedWrites()

  constructor(private readonly rt: SessionRuntime, private readonly temporaryPlaces: readonly string[] = systemTemporaryPlaces()) {
    rt.checkouts.onChange(({ state }) => {
      if (!state.checkout) return
      for (const [sessionId, session] of this.sessions) {
        if (session.watched.has(state.cwd)) rt.publish(sessionId, { type: 'git_context', cwd: state.cwd, gitContext: state.checkout })
      }
    })
    rt.checkouts.onStatus((cwd, status) => {
      for (const [sessionId, session] of this.sessions) {
        if (session.watched.has(cwd)) rt.publish(sessionId, { type: 'git_status', cwd, state: status })
      }
    })
  }

  async resolve(sessionId: string, turn: SessionFoldersTurn): Promise<SessionFolder[]> {
    const state = await this.stateOf(sessionId)
    state.actor = turn.actor
    state.place = { workingDirectory: resolve(resolveHomePath(turn.workingDirectory)), repositoryRoot: turn.repositoryRoot ?? null }
    await this.dropTemporaryFolders(state)
    if (!turn.isProjectSettled) await this.settleProject(sessionId, turn)
    await this.attachObserved(sessionId)
    state.refused.clear()
    await this.refresh(state, turn.actor)
    return this.foldersOf(sessionId)
  }

  private async dropTemporaryFolders(state: SessionFoldersState): Promise<void> {
    const { sessionId } = state
    const kept: SessionAttachedFolder[] = []
    for (const attached of state.attached) {
      const isAutomatic = !attached.byName && (attached.source === 'attached' || attached.source === 'observed')
      if (isAutomatic && await isInTemporaryPlace(attached.path, this.temporaryPlaces)) {
        log.info('session_folder_dropped', { sessionId, path: attached.path, reason: 'temporary_place' })
        continue
      }
      kept.push(attached)
    }
    if (kept.length === state.attached.length) return
    state.attached = kept
    await setSessionRecordFolders(sessionId, { attachedFolders: kept })
  }

  async settleProject(sessionId: string, turn: SessionFoldersTurn): Promise<void> {
    const state = await this.stateOf(sessionId)
    const attachedBefore = state.attachedBeforeTurn.splice(0)
    state.turnStarted = true
    state.preferences = turn.preferences
    if (turn.projectId) state.noProject = false
    else if (turn.noProject) state.noProject = true
    try {
      if (await this.hasProject(state, turn.actor)) return
      if (turn.projectId) {
        state.projectId = turn.projectId
        await setSessionRecordFolders(sessionId, { projectId: turn.projectId })
        return
      }
      if (state.noProject) return
      const projectFolder = projectFolderOf(turn)
      const existing = await projectOfProjectFolder(projectFolder, turn.actor)
      let taken: SessionProject | null = existing && { project: existing, formed: false }
      taken ??= await containerProjectOf(sessionId, projectFolder, turn.actor)
      for (const attached of attachedBefore) taken ??= await projectForAttachedFolder(sessionId, projectFolder, attached, turn.actor)
      if (taken) await this.takeProject(state, taken, turn.actor)
    } catch (error) {
      log.warn('session_project_not_settled', { sessionId, error: error instanceof Error ? error.message : String(error) })
    }
  }

  private async hasProject(state: SessionFoldersState, actor: Actor): Promise<boolean> {
    if (!state.projectId) return false
    const project = await projectsFor(actor).get(state.projectId)
    return !project || project.deletedAt === null
  }

  private async takeProject(state: SessionFoldersState, taken: SessionProject, actor: Actor): Promise<void> {
    const { sessionId } = state
    const { project, formed } = taken
    state.projectId = project.id
    state.project = project
    await setSessionRecordFolders(sessionId, { projectId: project.id })
    if (formed) await this.rt.recordActivity({ kind: 'session', id: sessionId }, actor, formationActivity(project))
    this.rt.publish(sessionId, { type: 'session_project', projectId: project.id, name: project.name })
    log.info('session_project_taken', { sessionId, projectId: project.id, formed })
    if (taken.plainName) void this.nameFormed(state, project, taken.plainName, actor)
  }

  private async nameFormed(state: SessionFoldersState, project: Project, plainName: string, actor: Actor): Promise<void> {
    const { sessionId } = state
    try {
      const hostId = getHostId()
      const [projectRoot] = project.roots
      const preferences = state.preferences
      if (await resolveProjectNaming(projectRoot.path, preferences?.codebaseNaming) !== 'generated') return
      const folders = project.roots.map((root) => ({
        name: root.name || hostPathBaseName(root.path),
        path: root.hostId === hostId ? root.path : undefined,
      }))
      const generated = await generateProjectName(this.rt, folders, projectRoot.path, (provider) => this.rt.seatForTurn(actor, provider), preferences, organizationForNew(actor.principal))
      const renamed = generated ? await renameFormed(project.id, plainName, generated, actor) : null
      if (!renamed) return
      log.info('session_project_named', { sessionId, projectId: renamed.id })
      if (state.projectId !== renamed.id) return
      state.project = renamed
      this.rt.publish(sessionId, { type: 'session_project', projectId: renamed.id, name: renamed.name })
    } catch (error) {
      log.warn('session_project_not_named', { sessionId, projectId: project.id, error: error instanceof Error ? error.message : String(error) })
    }
  }

  private async formForAttached(state: SessionFoldersState, attached: SessionAttachedFolder, actor: Actor, name?: string): Promise<void> {
    const { sessionId } = state
    if (!state.turnStarted) {
      state.attachedBeforeTurn.push(attached)
      return
    }
    try {
      if (state.noProject || !state.place || await this.hasProject(state, actor)) return
      const taken = await projectForAttachedFolder(sessionId, projectFolderOf(state.place), attached, actor, name)
      if (!taken) return
      await this.takeProject(state, taken, actor)
      await this.refresh(state, actor)
    } catch (error) {
      log.warn('session_project_not_formed', { sessionId, path: attached.path, error: error instanceof Error ? error.message : String(error) })
    }
  }

  async read(sessionId: string, actor: Actor): Promise<SessionFolder[]> {
    const state = await this.stateOf(sessionId)
    if (!state.entries) await this.refresh(state, actor)
    return this.foldersOf(sessionId)
  }

  foldersOf(sessionId: string): SessionFolder[] {
    return (this.sessions.get(sessionId)?.entries ?? []).map((entry) => entry.folder)
  }

  async skillFolders(session: Pick<SessionCtx, 'sessionId' | 'projectId' | 'noProject'>, actor: Actor): Promise<string[]> {
    const entries = this.sessions.get(session.sessionId)?.entries
    if (entries) return entries.filter(({ folder }) => folder.granted).map(({ folder }) => folder.path)
    if (!session.projectId || session.noProject) return []
    const project = await projectsFor(actor).get(session.projectId)
    if (!project || project.deletedAt !== null) return []
    const members = await membersOf(project, getHostId(), { includeGitFacts: false })
    return members.filter((member) => member.state !== 'missing').map((member) => resolve(member.path))
  }

  grantedPaths(sessionId: string): string[] {
    const paths = new Set<string>()
    for (const { folder, realPath, reached } of this.sessions.get(sessionId)?.entries ?? []) {
      if (!folder.granted) continue
      if (folder.repositoryPath !== folder.path) paths.add(join(folder.repositoryPath, '.git'))
      if (reached) continue
      paths.add(folder.path)
      paths.add(realPath)
    }
    return [...paths]
  }

  grantedFolderOf(sessionId: string, path: string): string | null {
    const target = resolve(path)
    const holder = (this.sessions.get(sessionId)?.entries ?? []).find(({ folder, realPath, reached }) => {
      return folder.granted && !reached && (isInsideRoot(folder.path, target) || isInsideRoot(realPath, target))
    })
    return holder?.folder.path ?? null
  }

  modeOf(sessionId: string): PermissionMode | undefined {
    return this.rt.activeSessions.get(sessionId)?.runInput?.permissionMode ?? this.rt.sessionPermissionModes.get(sessionId)
  }

  checkpointTargets(sessionId: string): SessionFolder[] {
    return this.foldersOf(sessionId).filter((folder) => folder.state === 'git')
  }

  async projectIdOf(sessionId: string): Promise<string | null> {
    return (await this.stateOf(sessionId)).projectId
  }

  async projectIdForTurn(sessionId: string, turnProjectId: string | null | undefined): Promise<string | null> {
    return (await this.stateOf(sessionId)).projectId ?? turnProjectId ?? null
  }

  recordFields(sessionId: string): SessionRecordFolders {
    const state = this.sessions.get(sessionId)
    const fields: SessionRecordFolders = {}
    if (state?.projectId) fields.projectId = state.projectId
    if (state?.attached.length) fields.attachedFolders = [...state.attached]
    return fields
  }

  promptFolders(sessionId: string): ProjectBlock | undefined {
    const state = this.sessions.get(sessionId)
    if (!state?.place) return undefined
    const folders = (state.entries ?? []).filter((entry) => entry.folder.granted).map(({ folder }) => ({ name: folder.name, path: folder.path, state: folder.state }))
    const hostId = getHostId()
    const awayFolders = projectFolders({ roots: state.project?.roots ?? [], repositories: state.project?.details?.repositories })
      .filter((folder) => !folder.roots.some((root) => root.hostId === hostId))
    const hasContainerHere = state.project?.roots.some((root) => root.container && root.hostId === hostId) ?? false
    const hosts = awayFolders.some((folder) => folder.roots.length > 0) ? readHostList() : []
    const notHere = awayFolders.flatMap(({ name, repositoryKey, roots: [root] }): ProjectBlockRemoteFolder[] => {
      if (repositoryKey) return hasContainerHere ? [] : [{ name, place: repositoryKey, host: null }]
      const host = hosts.find((each) => each.hostId === root?.hostId)
      return root && host ? [{ name, place: root.path, host: host.label || host.hostId }] : []
    })
    if (folders.length === 0 && notHere.length === 0) return undefined
    const { workingDirectory } = state.place
    const standsInFor = findTaskFolderContaining(workingDirectory)
    return {
      name: state.project?.name ?? null,
      workingDirectory: {
        name: basename(standsInFor && resolve(standsInFor.primaryPath) === resolve(workingDirectory) ? standsInFor.primaryRepositoryPath : workingDirectory),
        path: workingDirectory,
        state: this.rt.sessionCheckouts.getGitContext(sessionId) ? 'git' : 'plain',
      },
      folders,
      notHere,
    }
  }

  async attach(sessionId: string, path: string, source: SessionFolderSource, actor: Actor, options: { byName?: boolean } & AttachProject = {}): Promise<SessionFolder[]> {
    const attached = await this.addFolder(sessionId, path, source, actor, options.byName)
    if (!options.sessionOnly) await this.formForAttached(await this.stateOf(sessionId), attached, actor, options.projectName)
    return this.foldersOf(sessionId)
  }

  private async formationOf(state: SessionFoldersState, folder: string, source: SessionFolderSource, actor: Actor): Promise<{ name: string; joins: boolean } | null> {
    if (state.noProject || !state.turnStarted || !state.place || await this.hasProject(state, actor)) return null
    const offer = await formationFor(projectFolderOf(state.place), { path: folder, source }, actor)
    return offer && { name: offer.name, joins: offer.joins !== null }
  }

  private async addFolder(sessionId: string, path: string, source: SessionFolderSource, actor: Actor, byName = false): Promise<SessionAttachedFolder> {
    const folderPath = resolve(resolveHomePath(path))
    assertPathInScope('sessionAttachFolder', actor.principal, folderPath)
    const folderState = await folderStateOf(folderPath)
    if (folderState === 'missing') throw new Error(`"${folderPath}" is not a folder on this host.`)
    const state = await this.stateOf(sessionId)
    if (!state.entries) await this.refresh(state, actor)
    const realPath = await realPathOf(folderPath)
    const refusal = await refusalForSolusData(folderPath, realPath)
    if (refusal) throw new Error(refusal)
    const workingDirectory = state.place ? await realPathOf(state.place.workingDirectory) : null
    if (workingDirectory === realPath) {
      throw new Error(`"${folderPath}" is the working directory of the session.`)
    }
    const isShownOnly = (entry: FolderEntry): boolean => entry.realPath === realPath && !entry.folder.granted
    const holder = (state.entries ?? []).find((entry) => isInsideRoot(entry.realPath, realPath) && !isShownOnly(entry))
    if (holder) throw new Error(`"${folderPath}" is already in the session folder "${holder.folder.path}".`)
    const attached: SessionAttachedFolder = byName ? { path: folderPath, source, byName } : { path: folderPath, source }
    state.attached = [...state.attached.filter((entry) => resolve(entry.path) !== folderPath), attached]
    const reached = workingDirectory !== null && isInsideRoot(workingDirectory, realPath)
    const others = (state.entries ?? []).filter((each) => !isShownOnly(each))
    const entry: FolderEntry = { folder: attachedFolder(folderPath, folderState, source, namesTaken(state.place, others)), realPath, reached }
    this.setEntries(state, [...others, entry])
    await setSessionRecordFolders(sessionId, { attachedFolders: state.attached })
    log.info('session_folder_attached', { sessionId, path: folderPath, source, byName })
    return attached
  }

  async requestAttach(sessionId: string, path: string, source: SessionFolderSource, actor: Actor, options: AttachRequestOptions = {}): Promise<AttachOutcome> {
    const state = await this.stateOf(sessionId)
    if (!state.place && options.workingDirectory) {
      state.place = this.storedPlaceOf(sessionId) ?? { workingDirectory: resolve(resolveHomePath(options.workingDirectory)), repositoryRoot: null }
    }
    if (!state.entries) await this.refresh(state, actor)
    const modeOf = (id: string) => this.modeOf(id)
    const request: AttachRequest = {
      state,
      actor,
      source,
      get mode() { return modeOf(sessionId) },
      temporaryPlaces: this.temporaryPlaces,
      refresh: () => this.refresh(state, actor),
      holderOf: (held) => this.holderOf(state, held),
      grantedHolderOf: (realPath) => (state.entries ?? []).find((entry) => entry.folder.granted && isInsideRoot(entry.realPath, realPath))?.folder.path ?? null,
      attach: async (folder, project = {}) => { await this.attach(sessionId, folder, source, actor, { byName: options.byName, ...project }) },
      formationOf: (folder) => this.formationOf(state, folder, source, actor),
      standInFor: (member) => this.standInFor(state, member, actor),
    }
    return requestAttach(request, path, options)
  }

  async attachUnasked(sessionId: string, path: string): Promise<string | null> {
    const actor = this.rt.actorOfSession(sessionId) ?? (await this.stateOf(sessionId)).actor
    if (!actor) return null
    const outcome = await this.requestAttach(sessionId, path, 'attached', actor)
    return outcome.kind === 'attached' || outcome.kind === 'available' ? outcome.folder : null
  }

  attachAllowed(sessionId: string, paths: readonly string[]): void {
    void this.attachFoldersOf(sessionId, paths, 'attached')
  }

  async adoptCreated(sessionId: string, path: string, addToProject: boolean, actor: Actor): Promise<{ addedToProject: boolean }> {
    const state = await this.stateOf(sessionId)
    if (!state.entries) await this.refresh(state, actor)
    const folder = resolve(resolveHomePath(path))
    const realPath = await realPathOf(folder)
    if (state.place && isInsideRoot(await realPathOf(projectFolderOf(state.place)), realPath)) {
      await this.refresh(state, actor)
      if (!await this.holderOf(state, folder)) await this.addFolder(sessionId, folder, 'created', actor)
      return { addedToProject: false }
    }
    const addedToProject = addToProject && await addProjectRoot(state, folder, actor)
    if ((state.entries ?? []).some((entry) => entry.folder.granted && isInsideRoot(entry.realPath, realPath))) {
      if (state.project) await this.refresh(state, actor)
      return { addedToProject }
    }
    if (!addToProject) {
      await this.addFolder(sessionId, folder, 'created', actor)
      return { addedToProject }
    }
    await this.attach(sessionId, folder, 'created', actor)
    const hostId = getHostId()
    const isRoot = state.project?.roots.some((root) => root.hostId === hostId && sameHostPath(root.path, folder)) ?? false
    return { addedToProject: addedToProject || isRoot }
  }

  observe(sessionId: string, event: NormalizedEvent): void {
    this.writes.observe(sessionId, event)
  }

  async attachObserved(sessionId: string): Promise<void> {
    await this.attachFoldersOf(sessionId, this.writes.take(sessionId), 'observed')
  }

  private async attachFoldersOf(sessionId: string, paths: readonly string[], source: 'attached' | 'observed'): Promise<void> {
    for (const path of paths) {
      try {
        await this.attachFolderOf(sessionId, path, source)
      } catch (error) {
        log.warn('session_folder_attach_failed', { sessionId, path, source, error: error instanceof Error ? error.message : String(error) })
      }
    }
  }

  private async attachFolderOf(sessionId: string, path: string, source: 'attached' | 'observed'): Promise<void> {
    const state = await this.stateOf(sessionId)
    const actor = this.rt.actorOfSession(sessionId) ?? state.actor
    if (!actor) return
    if (!state.entries) await this.refresh(state, actor)
    const isObserved = source === 'observed'
    const named = resolve(resolveHomePath(path))
    if (await this.holderOf(state, named, isObserved)) return
    const target = await attachTargetOf(named)
    if ('refused' in target || await this.holderOf(state, target.folder, isObserved)) return
    const automatic = await automaticAttachTarget(target.folder, this.temporaryPlaces)
    if ('refused' in automatic || await this.holderOf(state, automatic.folder, isObserved)) return
    if (isObserved && await folderStateOf(automatic.folder) !== 'git') return
    if (isObserved && await holdsRepositoryOf(state.place, state.entries ?? [], automatic.folder)) return
    await this.attach(sessionId, automatic.folder, source, actor)
  }

  private async holderOf(state: SessionFoldersState, path: string, orShown = false): Promise<string | null> {
    const realPath = await realPathOf(path)
    if (state.place && isInsideRoot(await realPathOf(state.place.workingDirectory), realPath)) return state.place.workingDirectory
    const holder = (state.entries ?? []).find((entry) => (orShown || entry.folder.granted) && isInsideRoot(entry.realPath, realPath))
    return holder?.folder.path ?? null
  }

  async detach(sessionId: string, path: string, actor: Actor): Promise<SessionFolder[]> {
    const folderPath = resolve(resolveHomePath(path))
    const state = await this.stateOf(sessionId)
    if (!state.entries) await this.refresh(state, actor)
    const entry = (state.entries ?? []).find((each) => each.folder.path === folderPath)
    if (entry?.folder.source === 'codebase') {
      throw new Error(`"${folderPath}" comes from the project of the session. Remove it from the project.`)
    }
    const attached = state.attached.filter((each) => resolve(each.path) !== folderPath)
    if (attached.length === state.attached.length) return this.foldersOf(sessionId)
    state.attached = attached
    await setSessionRecordFolders(sessionId, { attachedFolders: attached })
    this.setEntries(state, (state.entries ?? []).filter((each) => each !== entry))
    log.info('session_folder_detached', { sessionId, path: folderPath })
    return this.foldersOf(sessionId)
  }

  async reread(sessionId: string, actor: Actor): Promise<SessionFolder[]> {
    await this.refresh(await this.stateOf(sessionId), actor)
    return this.foldersOf(sessionId)
  }

  private async standInFor(state: SessionFoldersState, member: string, actor: Actor): Promise<AttachOutcome | null> {
    const { sessionId } = state
    const taskFolder = taskFolderOf(state)
    if (!taskFolder || await folderStateOf(member) !== 'git') return null
    const known = await worktreeOfMember(taskFolder, await realPathOf(member))
    if (known) return { kind: 'available', folder: known }
    try {
      await this.rt.taskFolders.addRepository(sessionId, member, actor)
      const after = taskFolderOf(state)
      const made = after ? await worktreeOfMember(after, await realPathOf(member)) : null
      return made ? { kind: 'attached', folder: made, addedToProject: false } : { kind: 'invalid', message: `${member} got no worktree in the task folder of the session.` }
    } catch (error) {
      return { kind: 'invalid', message: error instanceof Error ? error.message : String(error) }
    }
  }

  async watchReply(sessionId: string, actor: Actor): Promise<Pick<WatchSessionResult, 'sessionFolders' | 'project'>> {
    const [sessionFolders, project] = await Promise.all([
      this.read(sessionId, actor).catch((error: unknown) => {
        log.warn('session_folders_watch_read_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
        return undefined
      }),
      this.projectIdOf(sessionId)
        .then((projectId) => (projectId ? getProject(ANY_ORGANIZATION, projectId) : null))
        .then((record) => (record && record.deletedAt === null ? { projectId: record.id, name: record.name } : undefined))
        .catch((error: unknown) => {
          log.warn('session_project_watch_read_failed', { sessionId, error: error instanceof Error ? error.message : String(error) })
          return undefined
        }),
    ])
    return { ...(sessionFolders && { sessionFolders }), ...(project && { project }) }
  }

  async folderChanged(path: string, actor: Actor): Promise<void> {
    const folderPath = resolve(resolveHomePath(path))
    for (const [sessionId, state] of this.sessions) {
      if (!state.entries?.some((entry) => entry.folder.path === folderPath)) continue
      await this.refresh(state, this.rt.actorOfSession(sessionId) ?? state.actor ?? actor)
    }
  }

  gitFolders(): { sessionId: string; folder: SessionFolder }[] {
    return [...this.sessions.keys()].flatMap((sessionId) => this.checkpointTargets(sessionId).map((folder) => ({ sessionId, folder })))
  }

  workspaceMoved(sessionId: string): void {
    this.sessions.delete(sessionId)
    this.rt.publish(sessionId, { type: 'session_folders', folders: [] })
  }

  private async stateOf(sessionId: string): Promise<SessionFoldersState> {
    const known = this.sessions.get(sessionId)
    if (known) return known
    const stored = await storedSessionFolders(sessionId)
    const raced = this.sessions.get(sessionId)
    if (raced) return raced
    const state: SessionFoldersState = {
      sessionId,
      projectId: stored?.projectId ?? null,
      attached: stored?.attachedFolders ?? [],
      project: null,
      entries: null,
      place: null,
      watched: new Set(),
      published: '[]',
      openCards: new Map(),
      refused: new Set(),
      actor: null,
      noProject: false,
      turnStarted: false,
      attachedBeforeTurn: [],
      preferences: undefined,
    }
    this.sessions.set(sessionId, state)
    return state
  }

  private storedPlaceOf(sessionId: string): SessionWorkingPlace | null {
    const git = this.rt.sessionCheckouts.getGitContext(sessionId)
    const workingDirectory = this.rt.sessionCheckouts.sessionCheckoutPaths.get(sessionId)
      ?? this.rt.activeSessions.get(sessionId)?.runInput?.workingDirectory
      ?? resolveSessionLineageById(sessionId)?.active.cwd
      ?? getIndexedSession(sessionId)?.cwd
    if (!workingDirectory) return null
    return { workingDirectory: resolveHomePath(workingDirectory), repositoryRoot: git?.repoRoot ?? getIndexedSession(sessionId)?.projectRoot ?? null }
  }

  private async refresh(state: SessionFoldersState, actor: Actor): Promise<void> {
    const { sessionId } = state
    state.place ??= this.storedPlaceOf(sessionId)
    const project = state.projectId ? await projectsFor(actor).get(state.projectId) : null
    state.project = project && project.deletedAt === null ? project : null
    const members = state.project ? await membersOf(state.project, getHostId(), { includeGitFacts: false }) : []

    const workingDirectory = state.place ? await realPathOf(state.place.workingDirectory) : null
    const repositoryRoot = state.place?.repositoryRoot ? await realPathOf(state.place.repositoryRoot) : null
    const isReached = (realPath: string): boolean => workingDirectory !== null && isInsideRoot(workingDirectory, realPath)
    const standIns = await taskFolderStandIns(taskFolderOf(state), members)
    const entries = new Map<string, FolderEntry>()
    for (const member of members) {
      if (member.state === 'missing') continue
      const worktreePath = await standIns(member)
      if (worktreePath === NOT_A_FOLDER) continue
      const folder = folderOfMember(member, member.state, worktreePath)
      const realPath = await realPathOf(folder.path)
      if (realPath === workingDirectory || realPath === repositoryRoot) continue
      if (!entries.has(realPath)) entries.set(realPath, { folder, realPath, reached: isReached(realPath) })
    }
    await this.addAttachedEntries(state, entries, workingDirectory)
    this.setEntries(state, await outsideSolusData([...entries.values()]))
  }

  private async addAttachedEntries(state: SessionFoldersState, entries: Map<string, FolderEntry>, workingDirectory: string | null): Promise<void> {
    const observedLast = [...state.attached].sort((a, b) => Number(a.source === 'observed') - Number(b.source === 'observed'))
    for (const attached of observedLast) {
      const path = resolve(attached.path)
      const folderState = await folderStateOf(path)
      if (folderState === 'missing') continue
      const realPath = await realPathOf(path)
      if (realPath === workingDirectory || entries.has(realPath)) continue
      const held = [...entries.values()]
      if (attached.source === 'observed' && await holdsRepositoryOf(state.place, held, path)) continue
      const reached = workingDirectory !== null && isInsideRoot(workingDirectory, realPath)
      entries.set(realPath, { folder: attachedFolder(path, folderState, attached.source, namesTaken(state.place, held)), realPath, reached })
    }
  }

  private setEntries(state: SessionFoldersState, entries: FolderEntry[]): void {
    const { sessionId } = state
    state.entries = entries.sort(byPath)
    const folders = state.entries.map((entry) => entry.folder)
    const serialized = JSON.stringify(folders)
    if (serialized !== state.published) {
      state.published = serialized
      this.rt.publish(sessionId, { type: 'session_folders', folders })
    }
    const gitPaths = new Set(folders.filter((folder) => folder.state === 'git').map((folder) => folder.path))
    for (const path of state.watched) if (!gitPaths.has(path)) state.watched.delete(path)
    for (const path of gitPaths) {
      if (state.watched.has(path)) continue
      state.watched.add(path)
      const known = this.rt.checkouts.get(path)?.checkout
      if (known) this.rt.publish(sessionId, { type: 'git_context', cwd: path, gitContext: known })
      void this.rt.checkouts.refresh(path).catch((error) => log.warn('session_folder_refresh_failed', { sessionId, cwd: path, error: String(error) }))
    }
  }
}

async function outsideSolusData(entries: FolderEntry[]): Promise<FolderEntry[]> {
  const kept: FolderEntry[] = []
  for (const entry of entries) {
    if (!await refusalForSolusData(entry.folder.path, entry.realPath)) kept.push(entry)
  }
  return kept
}

function taskFolderOf(state: SessionFoldersState): TaskFolder | null {
  return state.place ? findTaskFolderContaining(state.place.workingDirectory) : null
}

function folderOfMember(member: ProjectMemberFolder, state: SessionFolder['state'], worktreePath: string | null): SessionFolder {
  const repositoryPath = resolve(member.path)
  return { path: worktreePath ?? repositoryPath, name: member.name, state, repositoryPath, source: 'codebase', granted: true }
}

async function holdsRepositoryOf(place: SessionWorkingPlace | null, entries: readonly FolderEntry[], folder: string): Promise<boolean> {
  const repository = await sharedGitDirectoryOf(folder)
  if (!repository) return false
  const held = entries.filter((entry) => entry.folder.state === 'git').map((entry) => entry.folder.path)
  if (place) held.push(place.workingDirectory)
  return (await Promise.all(held.map(sharedGitDirectoryOf))).includes(repository)
}

function namesTaken(place: SessionWorkingPlace | null, entries: readonly FolderEntry[]): Set<string> {
  const names = new Set(entries.map((entry) => entry.folder.name))
  if (place) names.add(basename(place.repositoryRoot ?? place.workingDirectory))
  return names
}

function attachedFolder(path: string, state: SessionFolder['state'], source: SessionFolderSource, taken: ReadonlySet<string>): SessionFolder {
  const name = basename(path)
  const shownName = taken.has(name) ? `${name} (${basename(dirname(path))})` : name
  return { path, name: shownName, state, repositoryPath: path, source, granted: source !== 'observed' }
}
