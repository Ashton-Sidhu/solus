import { readFileSync, watch, type FSWatcher } from 'node:fs'
import { basename, dirname } from 'node:path'
import { z } from 'zod'
import { createLogger } from '../logger'

const log = createLogger('main', 'member-users')


const MANAGED_USERS_FILE = '/run/solus-managed/member-users.json'

const usernameSchema = z.string().regex(/^[a-z_][a-z0-9_-]{0,31}$/)

const absolutePathSchema = z.string().regex(/^\/[^\0]*$/)

const memberUserSchema = z.object({
  userId: z.string().regex(/^[A-Za-z0-9_-]{1,128}$/),
  username: usernameSchema,
  uid: z.number().int().positive(),
  home: absolutePathSchema,
  secrets: absolutePathSchema,
})

const layoutSchema = z.object({
  switch: absolutePathSchema,
  shared: absolutePathSchema,
  reviews: absolutePathSchema,
})
const usersFileSchema = z.object({ layout: layoutSchema, users: z.array(memberUserSchema) })

export type MemberUser = z.infer<typeof memberUserSchema>
export type MemberLayout = z.infer<typeof layoutSchema>

export interface MemberUsersChange {
  added: MemberUser[]
  removed: MemberUser[]
  layoutChanged: boolean
}

export class MemberUsers {
  private users = new Map<string, MemberUser>()
  private currentLayout: MemberLayout | null = null
  private watcher: FSWatcher | null = null

  constructor(readonly path: string) {
    this.read()
  }

  userOf(userId: string): MemberUser | null {
    return this.users.get(userId) ?? null
  }

  all(): MemberUser[] {
    return [...this.users.values()]
  }

  layout(): MemberLayout | null {
    return this.currentLayout
  }

  userNamed(username: string): MemberUser | null {
    for (const user of this.users.values()) if (user.username === username) return user
    return null
  }

  read(): MemberUsersChange {
    let text: string
    try {
      text = readFileSync(this.path, 'utf8')
    } catch {
      return this.replace(new Map(), this.currentLayout)
    }
    let parsed: z.infer<typeof usersFileSchema>
    try {
      parsed = usersFileSchema.parse(JSON.parse(text))
    } catch (error) {
      log.error('member_users_file_invalid', { path: this.path, error: error instanceof Error ? error.message : String(error) })
      return { added: [], removed: [], layoutChanged: false }
    }
    return this.replace(new Map(parsed.users.map((user) => [user.userId, user])), parsed.layout)
  }

  watch(onChange: (change: MemberUsersChange) => void): void {
    if (this.watcher) return
    const name = basename(this.path)
    try {
      this.watcher = watch(dirname(this.path), (_event, filename) => {
        if (filename !== null && filename !== name) return
        const change = this.read()
        if (change.added.length || change.removed.length || change.layoutChanged) onChange(change)
      })
    } catch (error) {
      log.error('member_users_watch_failed', { path: this.path, error: error instanceof Error ? error.message : String(error) })
    }
  }

  close(): void {
    this.watcher?.close()
    this.watcher = null
  }

  private replace(next: Map<string, MemberUser>, layout: MemberLayout | null): MemberUsersChange {
    const added = [...next.values()].filter((user) => !sameUser(this.users.get(user.userId), user))
    const removed = [...this.users.values()].filter((user) => !sameUser(next.get(user.userId), user))
    const layoutChanged = JSON.stringify(layout) !== JSON.stringify(this.currentLayout)
    this.users = next
    this.currentLayout = layout
    if (added.length || removed.length || layoutChanged) {
      log.info('member_users_changed', { added: added.map((user) => user.userId), removed: removed.map((user) => user.userId), layoutChanged })
    }
    return { added, removed, layoutChanged }
  }
}

function sameUser(a: MemberUser | undefined, b: MemberUser): boolean {
  return !!a && a.username === b.username && a.uid === b.uid && a.home === b.home && a.secrets === b.secrets
}

export function memberUsersFilePath(): string | null {
  const named = process.env.SOLUS_MEMBER_USERS_FILE?.trim()
  if (named) return named
  return process.env.SOLUS_MANAGED_RUNTIME === 'cloudflare' ? MANAGED_USERS_FILE : null
}

let current: MemberUsers | null = null

export function useMemberUsers(users: MemberUsers | null): void {
  current = users
}

export function memberUsers(): MemberUsers | null {
  return current
}

export const WORKSPACE_PREPARING_CODE = 'WORKSPACE_PREPARING'

export class WorkspacePreparingError extends Error {
  readonly code = WORKSPACE_PREPARING_CODE

  constructor() {
    super('Setting up your workspace on this host for the first time. Try again in a moment.')
    this.name = 'WorkspacePreparingError'
  }
}
