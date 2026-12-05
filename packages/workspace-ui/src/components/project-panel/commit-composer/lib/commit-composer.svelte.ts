import { SvelteSet } from 'svelte/reactivity'
import type { ChangedFileStat, IpcContext } from '@solus/contracts/types'
import type { HostApi } from '@solus/client-core/host-api'
import { filterFiles, orderedSelection } from './commit-composer'

export class CommitComposerState {
  files = $state<ChangedFileStat[]>([])
  loading = $state(true)
  loadError = $state<string | null>(null)
  selected = new SvelteSet<string>()
  message = $state('')
  query = $state('')

  async load(api: HostApi, ctx: IpcContext): Promise<void> {
    this.loading = true
    this.loadError = null
    try {
      const files = await api.diffStats(ctx, { scope: { kind: 'working-tree' } })
      this.files = files
      this.selected.clear()
      for (const file of files) this.selected.add(file.path)
    } catch (error) {
      this.loadError = error instanceof Error ? error.message : String(error)
    } finally {
      this.loading = false
    }
  }

  toggle(path: string): void {
    if (this.selected.has(path)) this.selected.delete(path)
    else this.selected.add(path)
  }

  selectAll(): void {
    for (const file of this.visibleFiles) this.selected.add(file.path)
  }

  selectNone(): void {
    for (const file of this.visibleFiles) this.selected.delete(file.path)
  }

  get visibleFiles(): ChangedFileStat[] {
    return filterFiles(this.files, this.query)
  }

  get visibleSelectedCount(): number {
    return this.visibleFiles.reduce((count, file) => count + (this.selected.has(file.path) ? 1 : 0), 0)
  }

  get visibleSelection(): 'all' | 'some' | 'none' {
    const count = this.visibleSelectedCount
    if (count === 0) return 'none'
    return count === this.visibleFiles.length ? 'all' : 'some'
  }

  toggleVisible(): void {
    if (this.visibleSelection === 'all') this.selectNone()
    else this.selectAll()
  }

  get selectedFiles(): ChangedFileStat[] {
    return orderedSelection(this.files, this.selected)
  }

  get selectedPaths(): string[] {
    return this.selectedFiles.map((file) => file.path)
  }

  get canSubmit(): boolean {
    return !this.loading && this.selectedPaths.length > 0
  }
}
