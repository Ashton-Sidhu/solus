export const SESSION_GROUP_PAGE_SIZE = 8

const GROUP_PRIORITY = {
  question: 0,
  approval: 1,
  plan: 2,
  action: 3,
  limit: 4,
  error: 5,
  woke: 6,
  finished: 7,
  running: 8,
  starting: 9,
  background: 10,
}

export type SessionGroupStatus = keyof typeof GROUP_PRIORITY

export function urgentGroupStatus(current: SessionGroupStatus | null, next: SessionGroupStatus | null): SessionGroupStatus | null {
  return next && (!current || GROUP_PRIORITY[next] < GROUP_PRIORITY[current]) ? next : current
}

export function sessionGroupPreview<T>(
  children: readonly T[],
  idOf: (child: T) => string | undefined,
  parentIdOf: (child: T) => string | null | undefined,
  keepVisible: (child: T) => boolean,
  limit: number,
) {
  const byId = new Map(children.map(child => [idOf(child), child]))
  const branches = new Map<T | undefined, T[]>()
  for (const child of children) {
    const id = parentIdOf(child)
    const parent = id ? byId.get(id) : undefined
    const siblings = branches.get(parent)
    if (siblings) siblings.push(child)
    else branches.set(parent, [child])
  }
  const ordered: { child: T; depth: number; parent?: T }[] = []
  const visible = new Set<T>()
  const visit = (parent: T | undefined, depth: number) => {
    for (const child of branches.get(parent) ?? []) {
      if (ordered.length < limit || keepVisible(child)) visible.add(child)
      ordered.push({ child, depth, parent })
      visit(child, depth + 1)
      if (visible.has(child) && parent) visible.add(parent)
    }
  }
  visit(undefined, 1)
  const rows = ordered.filter(row => visible.has(row.child))
  return { rows, hiddenCount: ordered.length - rows.length }
}
