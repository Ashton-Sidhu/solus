
export const ACTIVE_ORGANIZATION_KEY = 'solus.activeOrganizationId'

export interface SelectionStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export interface OrganizationSelectionStorages {
  window: SelectionStorage | null
  device: SelectionStorage | null
}

export interface SelectableWorkspace {
  organizationId: string
  isActive: boolean
}

function read(storage: SelectionStorage | null, key: string): string | null {
  try {
    const value = storage?.getItem(key)
    return value ? value : null
  } catch {
    return null
  }
}

export class OrganizationSelection {
  private selected: string | null | undefined
  private readonly listeners = new Set<(organizationId: string | null) => void>()

  constructor(private readonly storages: () => OrganizationSelectionStorages = browserSelectionStorages) {}

  get organizationId(): string | null { return this.selected ?? null }

  subscribe(listener: (organizationId: string | null) => void): () => void {
    this.listeners.add(listener)
    return () => { this.listeners.delete(listener) }
  }

  organizationIdIn(workspaces: readonly SelectableWorkspace[]): string | null {
    if (this.selected === undefined && workspaces.length === 0) return null
    const storages = this.storages()
    const choice = this.selected === undefined
      ? read(storages.window, ACTIVE_ORGANIZATION_KEY) ?? read(storages.device, ACTIVE_ORGANIZATION_KEY)
      : this.selected
    return workspaces.some((workspace) => workspace.organizationId === choice)
      ? choice
      : (workspaces.find((workspace) => workspace.isActive) ?? workspaces[0])?.organizationId ?? null
  }

  reconcile(workspaces: readonly SelectableWorkspace[]): string | null {
    if (this.selected === undefined && workspaces.length === 0) return null
    const next = this.organizationIdIn(workspaces)
    this.update(next)
    write(this.storages().window, next)
    return next
  }

  set(organizationId: string): boolean {
    const changed = this.update(organizationId)
    const storages = this.storages()
    write(storages.window, organizationId)
    write(storages.device, organizationId)
    return changed
  }

  private update(organizationId: string | null): boolean {
    if (this.selected === organizationId) return false
    this.selected = organizationId
    for (const listener of this.listeners) listener(organizationId)
    return true
  }
}

function write(storage: SelectionStorage | null, organizationId: string | null): void {
  try {
    if (organizationId) storage?.setItem(ACTIVE_ORGANIZATION_KEY, organizationId)
    else storage?.removeItem(ACTIVE_ORGANIZATION_KEY)
  } catch {
  }
}

export const windowOrganizationSelection = new OrganizationSelection()

export function browserSelectionStorages(): OrganizationSelectionStorages {
  const scope = globalThis as { sessionStorage?: SelectionStorage; localStorage?: SelectionStorage }
  let window: SelectionStorage | null = null
  let device: SelectionStorage | null = null
  try { window = scope.sessionStorage ?? null } catch {}
  try { device = scope.localStorage ?? null } catch {}
  return { window, device }
}
