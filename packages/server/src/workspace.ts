import { existsSync, mkdirSync } from 'fs'
import { homedir } from 'os'
import { join } from 'path'
import { z } from 'zod'
import { CHAT_ROOT_NAME } from '@solus/contracts/chat'
import { createLogger } from './logger'
import { getServerSettings } from './host/settings'
import { expandHome } from './files/host-path'
import type { HostCapabilities, MemberFolderPlace } from '@solus/contracts/types'
import { memberFolderFor, otherMemberFolders } from './host/member-folders'
import { memberUsers } from './host/member-users'
import { applyMemberFiles } from './execution/seats/member-files'
import { solusDir } from './platform/paths'
import type { Principal } from './admission/principal'
import type { ProcessUser } from './cli-env'

export function setupProjectsRoot(
  settings: Pick<ReturnType<typeof getServerSettings>, 'projectsBaseDirectory'> = getServerSettings(),
  homeDirectory = homedir(),
  env: { SOLUS_PROJECTS_ROOT?: string } = process.env,
): string {
  const configured = settings.projectsBaseDirectory?.trim() || env.SOLUS_PROJECTS_ROOT?.trim()
  if (configured) return expandHome(configured, homeDirectory)
  return join(homeDirectory, 'projects')
}

const log = createLogger('main', 'workspace')

const chatIdSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)

export class ChatUnavailableError extends Error {
  constructor(folder: string) {
    super(`Chats are off on this host: ${folder} is a Git repository.`)
    this.name = 'ChatUnavailableError'
  }
}

export function makeChatFolder(home: string, chatId: string, member: ProcessUser | null = null): string {
  if (existsSync(join(home, '.git'))) {
    log.warn('chat_home_is_git_repository', { folder: home })
    throw new ChatUnavailableError(home)
  }
  const folder = join(home, CHAT_ROOT_NAME, chatIdSchema.parse(chatId))
  if (member) {
    applyMemberFiles(member, [{ kind: 'folder', path: folder, mode: 0o2775 }])
  } else {
    mkdirSync(folder, { recursive: true })
  }
  return folder
}

export function projectsRootFor(principal: Principal | undefined, hostRoot = setupProjectsRoot()): string {
  if (principal?.kind !== 'org-member') return hostRoot
  const memberFolder = join(hostRoot, memberFolderFor(principal.userId, principal.displayName))
  if (!memberUsers()) mkdirSync(memberFolder, { recursive: true })
  return memberFolder
}

export function projectsBaseDirectoryFor(principal: Principal | undefined): Required<Pick<HostCapabilities, 'projectsBaseDirectory' | 'projectsBaseDirectoryIsSet'>> {
  return {
    projectsBaseDirectory: projectsRootFor(principal),
    projectsBaseDirectoryIsSet: principal?.kind !== 'org-member' && !!getServerSettings().projectsBaseDirectory,
  }
}

export function memberFoldersFor(principal: Principal | undefined, hostRoot = setupProjectsRoot()): MemberFolderPlace[] {
  if (principal?.kind !== 'org-member') return []
  return otherMemberFolders(principal.userId)
    .map((folder) => ({ label: folder, path: join(hostRoot, folder) }))
    .filter((place) => existsSync(place.path))
    .sort((a, b) => a.label.localeCompare(b.label))
}

export function chatFolderFor(chatId: string, principal: Principal | undefined, hostRoot = setupProjectsRoot()): string {
  if (principal?.kind !== 'org-member') return makeChatFolder(chatHomeFor(principal, hostRoot), chatId)
  const user = memberUsers()?.userOf(principal.userId) ?? null
  return makeChatFolder(chatHomeFor(principal, hostRoot), chatId, user && { uid: user.uid })
}

export function chatHomeFor(principal: Principal | undefined, hostRoot = setupProjectsRoot()): string {
  return principal?.kind === 'org-member' ? projectsRootFor(principal, hostRoot) : solusDir()
}

export interface TaskFolderBase {
  baseFolder: string
  member: ProcessUser | null
}

export function taskFolderBaseFor(principal: Principal | undefined, hostRoot = setupProjectsRoot()): TaskFolderBase {
  if (principal?.kind !== 'org-member') return { baseFolder: solusDir(), member: null }
  const user = memberUsers()?.userOf(principal.userId) ?? null
  return { baseFolder: projectsRootFor(principal, hostRoot), member: user && { uid: user.uid } }
}
