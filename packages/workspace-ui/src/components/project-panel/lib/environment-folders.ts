import type { CodebaseMemberState, SessionFolder } from '@solus/contracts/codebases'
import { hostPathKey, isInsideHostPath, sameHostPath } from '@solus/contracts/host-path'
import type { GitState } from '@solus/contracts/types'
import type { CodebaseHostMembers, CodebaseHostPresence } from '../../../contexts/codebases/codebases.store.svelte'
import { changesRow } from './changes-row'
import { repositoriesInFolder } from './git-setup'
import type { TreeAgentRow } from './rail-agents'


export type EnvironmentFolderAction =
  | 'open-in-solus'
  | 'open-in-file-manager'
  | 'open-in-editor'
  | 'open-terminal'
  | 'attach'
  | 'detach'
  | 'add-to-codebase'
  | 'track-with-git'

export const ADD_FOLDER_LABEL = 'Add folder…'
export const NO_SESSION_NOTE = 'No session works here'
export const PLAIN_FOLDER_NOTE = 'This folder is not a repository, so it has no diff.'
export const OBSERVED_FOLDER_NOTE = 'The agent changed a file here, but the folder is not attached to the session. Attach it to give the agent the folder.'
const ISOLATED_NOTE = 'A worktree of this session: its changes stay out of the repository until they are merged.'
const OTHER_HOST_NOTE = 'A session changes only the folders on its own host.'

export type ChildSessionRow = Extract<TreeAgentRow, { kind: 'session' }>

export type EnvironmentMenuItem =
  | { kind: 'action'; key: string; action: EnvironmentFolderAction; label: string }
  | { kind: 'session'; key: string; session: ChildSessionRow; label: string }

export interface EnvironmentMenuHeading {
  name: string
  hostLabel: string | undefined
  isLocalHost: boolean
  state: string | null
}

export interface EnvironmentMenuSection {
  key: string
  place: 'working' | 'session' | 'other-host'
  path: string
  repositoryPath: string
  serverId: string | null
  heading: EnvironmentMenuHeading
  tooltip: string
  items: EnvironmentMenuItem[]
  emptyNote: string | null
}

export interface EnvironmentMenu {
  sections: EnvironmentMenuSection[]
  showsHeadings: boolean
  addFolderLabel: string | null
}

export interface EnvironmentMenuInput {
  working: {
    path: string
    name: string
    state: 'git' | 'plain' | null
  }
  folders: readonly SessionFolder[]
  draftMembers?: readonly { path: string; state: CodebaseMemberState }[]
  otherHosts: readonly OtherHostFolders[]
  host: { label: string | undefined; isLocal: boolean }
  codebaseName: string | null
  isInCodebase?(repositoryPath: string): boolean
  fileManagerName: string | null
  editorName?: string | null
  canOpenTerminal: boolean
  canAddFolder: boolean
}

const ACTION_LABEL = {
  'open-in-solus': 'Open in Solus',
  'open-terminal': 'Open terminal',
  attach: 'Attach to this session',
  detach: 'Detach from this session',
  'track-with-git': 'Track with Git',
} satisfies Record<Exclude<EnvironmentFolderAction, 'open-in-file-manager' | 'open-in-editor' | 'add-to-codebase'>, string>

function actionItems(folderKey: string, actions: readonly EnvironmentFolderAction[], input: Pick<EnvironmentMenuInput, 'fileManagerName' | 'editorName' | 'codebaseName'>): EnvironmentMenuItem[] {
  const items: EnvironmentMenuItem[] = []
  for (const action of actions) {
    const label =
      action === 'open-in-file-manager' ? (input.fileManagerName ? `Open in ${input.fileManagerName}` : null)
      : action === 'open-in-editor' ? (input.editorName ? `Open in ${input.editorName}` : null)
      : action === 'add-to-codebase' ? (input.codebaseName ? `Add to ${input.codebaseName}` : null)
      : ACTION_LABEL[action]
    if (label) items.push({ kind: 'action', key: `${action}:${folderKey}`, action, label })
  }
  return items
}

function sessionFolderActions(folder: SessionFolder, input: EnvironmentMenuInput): EnvironmentFolderAction[] {
  const actions: EnvironmentFolderAction[] = ['open-in-solus', 'open-in-file-manager', 'open-in-editor']
  if (input.canOpenTerminal) actions.push('open-terminal')
  if (!folder.granted) actions.push('attach')
  if (folder.granted && (folder.source === 'attached' || folder.source === 'created')) actions.push('detach')
  if (folder.source !== 'codebase' && !input.isInCodebase?.(folder.repositoryPath)) actions.push('add-to-codebase')
  if (folder.state === 'plain') actions.push('track-with-git')
  return actions
}

function workingSection(input: EnvironmentMenuInput, hasOtherFolders: boolean): EnvironmentMenuSection {
  const { working } = input
  const key = hostPathKey(working.path)
  const actions: EnvironmentFolderAction[] = ['open-in-solus', 'open-in-file-manager']
  if (hasOtherFolders) actions.push('open-in-editor')
  if (hasOtherFolders && input.canOpenTerminal) actions.push('open-terminal')
  if (working.state !== 'git' && repositoriesInFolder(working.path, input.folders, input.draftMembers ?? []) > 0) actions.push('track-with-git')
  return {
    key,
    place: 'working',
    path: working.path,
    repositoryPath: working.path,
    serverId: null,
    heading: { name: working.name, hostLabel: input.host.label, isLocalHost: input.host.isLocal, state: working.state === 'plain' ? 'No repository' : null },
    tooltip: [working.path, 'The working folder of this session', working.state === 'plain' ? PLAIN_FOLDER_NOTE : null].filter(Boolean).join(' · '),
    items: actionItems(key, actions, input),
    emptyNote: null,
  }
}

function sessionFolderSection(folder: SessionFolder, input: EnvironmentMenuInput): EnvironmentMenuSection {
  const key = hostPathKey(folder.path)
  const isIsolated = !sameHostPath(folder.path, folder.repositoryPath)
  const note = !folder.granted ? OBSERVED_FOLDER_NOTE : folder.state === 'plain' ? PLAIN_FOLDER_NOTE : isIsolated ? ISOLATED_NOTE : null
  return {
    key,
    place: 'session',
    path: folder.path,
    repositoryPath: folder.repositoryPath,
    serverId: null,
    heading: {
      name: folder.name,
      hostLabel: input.host.label,
      isLocalHost: input.host.isLocal,
      state: !folder.granted ? 'Not attached' : folder.state === 'plain' ? 'No repository' : null,
    },
    tooltip: [folder.path, note].filter(Boolean).join(' · '),
    items: actionItems(key, sessionFolderActions(folder, input), input),
    emptyNote: null,
  }
}

const MEMBER_STATE_NOTE = { git: null, plain: 'No repository', missing: 'Missing' } satisfies Record<CodebaseMemberState, string | null>

function otherHostSections(host: OtherHostFolders): EnvironmentMenuSection[] {
  return host.roots.map((root, index): EnvironmentMenuSection => {
    const sessions = host.sessions.filter((child) => {
      const holder = host.roots.findIndex((each) => isInsideHostPath(each.path, child.cwd))
      return (holder === -1 ? 0 : holder) === index
    })
    return {
      key: `${host.installationId}\n${hostPathKey(root.path)}`,
      place: 'other-host',
      path: root.path,
      repositoryPath: root.path,
      serverId: host.serverId,
      heading: { name: root.name, hostLabel: host.label, isLocalHost: host.isLocal, state: host.presenceNote ?? (root.state ? MEMBER_STATE_NOTE[root.state] : null) },
      tooltip: [root.path, OTHER_HOST_NOTE].join(' · '),
      items: sessions.map((child) => ({ kind: 'session', key: child.key, session: child, label: child.title })),
      emptyNote: sessions.length === 0 ? NO_SESSION_NOTE : null,
    }
  })
}

export function environmentMenu(input: EnvironmentMenuInput): EnvironmentMenu {
  const others = [
    ...input.folders.filter((folder) => !sameHostPath(folder.path, input.working.path)).map((folder) => sessionFolderSection(folder, input)),
    ...input.otherHosts.flatMap(otherHostSections),
  ]
  const sections = [workingSection(input, others.length > 0), ...others]
  return { sections, showsHeadings: sections.length > 1, addFolderLabel: input.canAddFolder ? ADD_FOLDER_LABEL : null }
}

export interface OtherHostRoot {
  path: string
  name: string
  state: CodebaseMemberState | null
}

export interface OtherHostFolders {
  installationId: string
  serverId: string | null
  label: string
  isLocal: boolean
  presence: CodebaseHostPresence
  presenceNote: string | null
  roots: OtherHostRoot[]
  sessions: ChildSessionRow[]
}

const PRESENCE_NOTE = { ready: null, away: 'Offline', unknown: 'Not connected' } satisfies Record<CodebaseHostPresence, string | null>

export function otherHostFolders(
  groups: readonly CodebaseHostMembers[],
  runServerId: string,
  childRows: readonly TreeAgentRow[],
  runnerOf: (hostId: string) => string,
  isLocalHost: (serverId: string) => boolean = () => false,
): OtherHostFolders[] {
  const sessions = childRows.filter((row): row is ChildSessionRow => row.kind === 'session')
  return groups
    .filter((group) => group.serverId !== runServerId)
    .map((group) => ({
      installationId: group.installationId,
      serverId: group.serverId,
      label: group.label ?? 'Unknown host',
      isLocal: !!group.serverId && isLocalHost(group.serverId),
      presence: group.presence,
      presenceNote: PRESENCE_NOTE[group.presence],
      roots: group.roots.map(({ root, member }) => ({ path: root.path, name: root.name, state: member?.state ?? null })),
      sessions: group.serverId ? sessions.filter((row) => runnerOf(row.serverId) === group.serverId) : [],
    }))
}

export function childRepositoryNote(status: GitState | null | undefined): string | null {
  if (!status) return null
  const changes = changesRow(status)
  const counts = changes.lines
    ? [changes.lines.insertions ? `+${changes.lines.insertions}` : '', changes.lines.deletions ? `−${changes.lines.deletions}` : ''].filter(Boolean).join(' ')
    : ''
  return [status.branch ?? 'Detached HEAD', counts].filter(Boolean).join(' · ')
}
