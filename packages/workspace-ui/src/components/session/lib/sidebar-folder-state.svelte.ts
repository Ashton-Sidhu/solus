import { SvelteSet } from 'svelte/reactivity'
import { z } from 'zod'

export const CLOSED_FOLDERS_STORAGE_KEY = 'solus.sidebar.closed-project-folders'

const closedFoldersSchema = z.array(z.string())

export class SidebarFolderState {
  private readonly closedKeys: SvelteSet<string>
  private readonly showAllKeys = new SvelteSet<string>()

  constructor(private readonly storage: Pick<Storage, 'getItem' | 'setItem'> | null) {
    this.closedKeys = new SvelteSet(readClosedKeys(storage))
  }

  isOpen(folderKey: string): boolean {
    return !this.closedKeys.has(folderKey)
  }

  setOpen(folderKey: string, isOpen: boolean): void {
    if (isOpen === this.isOpen(folderKey)) return
    if (isOpen) this.closedKeys.delete(folderKey)
    else this.closedKeys.add(folderKey)
    try {
      this.storage?.setItem(CLOSED_FOLDERS_STORAGE_KEY, JSON.stringify([...this.closedKeys]))
    } catch {
    }
  }

  toggle(folderKey: string): void {
    this.setOpen(folderKey, !this.isOpen(folderKey))
  }

  showsAllSessions(folderKey: string): boolean {
    return this.showAllKeys.has(folderKey)
  }

  toggleSessionPreview(folderKey: string): void {
    if (!this.showAllKeys.delete(folderKey)) this.showAllKeys.add(folderKey)
  }
}

function readClosedKeys(storage: Pick<Storage, 'getItem'> | null): string[] {
  try {
    const raw = storage?.getItem(CLOSED_FOLDERS_STORAGE_KEY)
    if (!raw) return []
    const parsed = closedFoldersSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : []
  } catch {
    return []
  }
}
