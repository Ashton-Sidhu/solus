import { sameItems } from '@solus/client-core/keep-equal'
import { threadKey, type SolusFolderShell, type ThreadDirectory } from '../threads/thread-directory'
import { Listeners } from '../../lib/listeners'
import type { HostRow, HostRows } from './host-rows'

export const HOME_FOLDER_PATH = '~'

const HOME_FOLDER_NAME = 'Home folder'
const NEVER = new Date(0).toISOString()
const NO_CHOICES: readonly SolusFolderShell[] = []

export interface FolderChoicesDeps {
  threads: Pick<ThreadDirectory, 'folders' | 'changes'>
  hostRows: Pick<HostRows, 'rows' | 'changes'>
}

export function isHomeFolder(choice: Pick<SolusFolderShell, 'folder'>): boolean {
  return choice.folder.path === HOME_FOLDER_PATH
}

export class FolderChoices {
  readonly changes = new Listeners()
  private shown: readonly SolusFolderShell[] = []
  private byHost = new Map<string, readonly SolusFolderShell[]>()
  private byKey = new Map<string, SolusFolderShell>()
  private readonly homes = new Map<string, SolusFolderShell>()
  private seenFolders: readonly SolusFolderShell[] | null = null
  private seenRows: readonly HostRow[] | null = null

  constructor(private readonly deps: FolderChoicesDeps) {
    deps.threads.changes.subscribe(() => this.follow())
    deps.hostRows.changes.subscribe(() => this.follow())
    this.follow()
  }

  choices = (): readonly SolusFolderShell[] => this.shown

  choicesOf = (hostId: string): readonly SolusFolderShell[] => this.byHost.get(hostId) ?? NO_CHOICES

  choice = (hostId: string, path: string): SolusFolderShell | undefined => this.byKey.get(threadKey(hostId, path))

  private follow(): void {
    const folders = this.deps.threads.folders()
    const rows = this.deps.hostRows.rows()
    if (folders === this.seenFolders && rows === this.seenRows) return
    this.seenFolders = folders
    this.seenRows = rows
    const hostsWithFolder = new Set(folders.map((folder) => folder.hostId))
    const next = [...folders]
    for (const row of rows) {
      if (row.readiness === 'ready' && !hostsWithFolder.has(row.hostId)) next.push(this.homeOf(row))
    }
    if (sameItems(next, this.shown)) return
    const byHost = new Map<string, SolusFolderShell[]>()
    for (const choice of next) {
      const held = byHost.get(choice.hostId)
      if (held) held.push(choice)
      else byHost.set(choice.hostId, [choice])
    }
    this.byHost = new Map([...byHost].map(([hostId, choices]) => {
      const held = this.byHost.get(hostId)
      return [hostId, held && sameItems(choices, held) ? held : choices]
    }))
    this.byKey = new Map(next.map((choice) => [choice.key, choice]))
    this.shown = next
    this.changes.notify()
  }

  private homeOf(row: HostRow): SolusFolderShell {
    const held = this.homes.get(row.hostId)
    if (held?.hostLabel === row.label) return held
    const home: SolusFolderShell = {
      key: threadKey(row.hostId, HOME_FOLDER_PATH),
      hostId: row.hostId,
      hostLabel: row.label,
      folder: { key: HOME_FOLDER_PATH, path: HOME_FOLDER_PATH, folderName: HOME_FOLDER_NAME, addedAt: NEVER, lastUsedAt: NEVER, repositoryKey: null },
    }
    this.homes.set(row.hostId, home)
    return home
  }
}
