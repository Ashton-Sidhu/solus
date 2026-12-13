import { sameItems } from '@solus/client-core/keep-equal'
import { KeyedListeners } from '../../lib/listeners'
import { threadKey } from '../threads/thread-directory'
import type { SessionRow } from './session-row'

const EMPTY: readonly SessionRow[] = []

export class SessionGroups {
  readonly changes = new KeyedListeners()
  private readonly roots = new Map<string, string>()
  private readonly expanded = new Set<string>()
  private readonly members = new Map<string, readonly SessionRow[]>()

  children = (key: string) => this.members.get(key) ?? EMPTY

  rootOf(key: string): string {
    return this.roots.get(key) ?? key
  }

  isOpen(key: string): boolean {
    return this.expanded.has(key)
  }

  setOpen(key: string, open: boolean): void {
    if (open === this.isOpen(key)) return
    if (open) this.expanded.add(key)
    else this.expanded.delete(key)
    this.changes.notify(key)
  }

  refresh(rows: readonly SessionRow[], byKey: ReadonlyMap<string, SessionRow>, reset: boolean): void {
    if (reset) {
      const open = [...this.expanded]
      this.expanded.clear()
      for (const key of open) this.changes.notify(key)
    }
    this.roots.clear()
    const unique = new Map<string, SessionRow | null>()
    for (const row of rows) {
      if (row.placement.archivedAt !== null) continue
      unique.set(row.sessionId, unique.has(row.sessionId) ? null : row)
    }
    const next = new Map<string, SessionRow[]>()
    for (const row of rows) {
      if (!row.record.parentSessionId || row.placement.archivedAt !== null) continue
      const root = this.findRoot(row, byKey, unique)
      if (!root) continue
      this.roots.set(row.key, root.key)
      const children = next.get(root.key)
      if (children) children.push(row)
      else next.set(root.key, [row])
    }
    for (const key of this.members.keys()) {
      if (next.has(key)) continue
      this.members.delete(key)
      this.expanded.delete(key)
      this.changes.notify(key)
    }
    for (const [key, children] of next) {
      children.sort((a, b) => b.record.createdAt - a.record.createdAt || a.key.localeCompare(b.key))
      this.replace(key, children)
    }
  }

  private findRoot(row: SessionRow, byKey: ReadonlyMap<string, SessionRow>, unique: ReadonlyMap<string, SessionRow | null>): SessionRow | null {
    const seen = new Set<string>()
    let root = row
    while (root.record.parentSessionId) {
      if (seen.has(root.key)) return null
      seen.add(root.key)
      const parentId = root.record.parentSessionId
      const parent = byKey.get(threadKey(root.hostId, parentId)) ?? unique.get(parentId)
      if (!parent || parent.placement.archivedAt !== null) return null
      root = parent
    }
    return root.placement.isListed ? root : null
  }

  update(changed: readonly string[], byKey: ReadonlyMap<string, SessionRow>): void {
    const roots = new Set(changed.map(key => this.roots.get(key)))
    for (const key of roots) {
      if (key) this.replace(key, this.children(key).map(child => byKey.get(child.key) ?? child))
    }
  }

  private replace(key: string, children: readonly SessionRow[]): void {
    if (sameItems(this.children(key), children)) return
    this.members.set(key, children)
    this.changes.notify(key)
  }
}
