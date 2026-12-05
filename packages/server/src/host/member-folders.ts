import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { createLogger } from '../logger'
import { memberUsers, WorkspacePreparingError } from './member-users'

const log = createLogger('main', 'member-folders')


export const memberFolderSegmentSchema = z.string().regex(/^[A-Za-z0-9_-]{1,128}$/)

const MAX_MEMBER_FOLDER_LENGTH = 48
const ID_SLUG_LENGTH = 6

export function memberFolderName(name: string): string {
  const folder = name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, MAX_MEMBER_FOLDER_LENGTH)
    .replace(/-+$/, '')
  return folder || 'member'
}

export interface MemberFoldersDeps {
  db: DatabaseSync
  roots: () => string[]
}

export class MemberFolders {
  private readonly folders = new Map<string, string>()
  private readonly userIds = new Map<string, string>()

  constructor(private readonly deps: MemberFoldersDeps) {}

  folderOf(userId: string, name?: string): string {
    const safeUserId = memberFolderSegmentSchema.parse(userId)
    const recorded = this.recorded(safeUserId)
    if (recorded) return recorded
    if (!name?.trim()) return safeUserId
    const roots = this.deps.roots()
    const predates = roots.some((root) => existsSync(join(root, safeUserId)))
    const folder = predates ? safeUserId : this.freeFolder(memberFolderName(name), safeUserId, roots)
    this.deps.db.prepare('INSERT INTO member_folder (user_id, folder) VALUES (?, ?)').run(safeUserId, folder)
    this.remember(safeUserId, folder)
    log.info('member_folder_named', { userId: safeUserId, folder })
    return folder
  }

  recordedFolderOf(key: string): string | null {
    return memberFolderSegmentSchema.safeParse(key).success ? this.recorded(key) : null
  }

  userIdOf(folder: string): string | null {
    const cached = this.userIds.get(folder)
    if (cached) return cached
    const row = z.object({ user_id: z.string() }).nullish().parse(
      this.deps.db.prepare('SELECT user_id FROM member_folder WHERE folder = ?').get(folder),
    )
    if (!row) return null
    this.remember(row.user_id, folder)
    return row.user_id
  }

  all(): { userId: string; folder: string }[] {
    return z.array(z.object({ user_id: z.string(), folder: z.string() }))
      .parse(this.deps.db.prepare('SELECT user_id, folder FROM member_folder').all())
      .map((row) => ({ userId: row.user_id, folder: row.folder }))
  }

  private recorded(userId: string): string | null {
    const cached = this.folders.get(userId)
    if (cached) return cached
    const row = z.object({ folder: z.string() }).nullish().parse(
      this.deps.db.prepare('SELECT folder FROM member_folder WHERE user_id = ?').get(userId),
    )
    if (!row) return null
    this.remember(userId, row.folder)
    return row.folder
  }

  private freeFolder(base: string, userId: string, roots: string[]): string {
    const taken = (folder: string) =>
      !!this.deps.db.prepare('SELECT 1 FROM member_folder WHERE folder = ?').get(folder)
      || roots.some((root) => existsSync(join(root, folder)))
    const id = userId.toLowerCase().replace(/[^a-z0-9]/g, '') || 'member'
    const named = (suffix: string) => `${base.slice(0, MAX_MEMBER_FOLDER_LENGTH - suffix.length - 1).replace(/-+$/, '')}-${suffix}`
    for (let length = ID_SLUG_LENGTH; length < id.length + ID_SLUG_LENGTH; length += ID_SLUG_LENGTH) {
      const candidate = named(id.slice(0, length))
      if (!taken(candidate)) return candidate
    }
    let attempt = 2
    while (taken(named(`${id.slice(0, ID_SLUG_LENGTH)}-${attempt}`))) attempt++
    return named(`${id.slice(0, ID_SLUG_LENGTH)}-${attempt}`)
  }

  private remember(userId: string, folder: string): void {
    this.folders.set(userId, folder)
    this.userIds.set(folder, userId)
  }
}

let current: MemberFolders | null = null

export function useMemberFolders(folders: MemberFolders | null): void {
  current = folders
}

export function memberFolderFor(userId: string, name?: string): string {
  const users = memberUsers()
  if (users) {
    const user = users.userOf(memberFolderSegmentSchema.parse(userId))
    if (!user) throw new WorkspacePreparingError()
    return user.username
  }
  return current ? current.folderOf(userId, name) : memberFolderSegmentSchema.parse(userId)
}

export function recordedMemberFolder(key: string): string {
  const users = memberUsers()
  if (users) return users.userOf(key)?.username ?? key
  return current?.recordedFolderOf(key) ?? key
}

export function otherMemberFolders(userId: string): string[] {
  const users = memberUsers()
  const folders = users
    ? users.all().map((user) => ({ userId: user.userId, folder: user.username }))
    : current?.all() ?? []
  return folders.filter((entry) => entry.userId !== userId).map((entry) => entry.folder)
}

export function isMemberFolder(folder: string): boolean {
  const users = memberUsers()
  return users ? users.userNamed(folder) !== null : current?.userIdOf(folder) != null
}
