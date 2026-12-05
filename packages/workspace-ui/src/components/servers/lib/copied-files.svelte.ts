import { SvelteSet } from 'svelte/reactivity'
import type { SolusAPI } from '@solus/contracts/host-api'
import type { IgnoredProjectFile, IgnoredProjectFiles } from '@solus/contracts/types'
import { includeChanges, initialSelection, isCopyable, type CopiedFilesRepository } from './copied-files'

type CopiedFilesApi = Pick<SolusAPI, 'listIgnoredProjectFiles' | 'setWorktreeIncluded'>

export class CopiedFilesDraft {
  files = $state<IgnoredProjectFile[]>([])
  truncated = $state(false)
  hasIncludeFile = $state(true)
  status = $state<'loading' | 'ready' | 'saving' | 'failed'>('loading')
  error = $state('')
  readonly chosen = new SvelteSet<string>()

  constructor(private readonly api: CopiedFilesApi, private readonly cwd: string) {}

  copyable = $derived(this.files.filter(isCopyable))
  changes = $derived(includeChanges(this.files, this.chosen))
  chosenBytes = $derived(this.files.reduce((total, file) => total + (this.chosen.has(file.path) ? file.byteLength : 0), 0))
  allChosen = $derived(this.copyable.length > 0 && this.copyable.every((file) => this.chosen.has(file.path)))

  async load(): Promise<void> {
    this.status = 'loading'
    this.error = ''
    try {
      this.#show(await this.api.listIgnoredProjectFiles(this.cwd))
    } catch {
      this.status = 'failed'
      this.error = 'Could not read the files git ignores in this project.'
    }
  }

  toggle(path: string, checked: boolean): void {
    if (checked) this.chosen.add(path)
    else this.chosen.delete(path)
  }

  toggleAll(): void {
    const next = !this.allChosen
    for (const file of this.copyable) this.toggle(file.path, next)
  }

  async save(): Promise<boolean> {
    if (this.status !== 'ready') return false
    this.status = 'saving'
    this.error = ''
    try {
      this.#show(await this.api.setWorktreeIncluded(this.cwd, this.changes))
      return true
    } catch {
      this.status = 'ready'
      this.error = 'Could not save .worktreeinclude. Try again.'
      return false
    }
  }

  #show(list: IgnoredProjectFiles): void {
    this.files = list.files
    this.truncated = list.truncated
    this.hasIncludeFile = list.hasIncludeFile
    this.chosen.clear()
    for (const path of initialSelection(list.files, list.hasIncludeFile)) this.chosen.add(path)
    this.status = 'ready'
  }
}

export interface CopiedFilesSection extends CopiedFilesRepository {
  draft: CopiedFilesDraft
}

export class CopiedFilesDrafts {
  sections = $state<CopiedFilesSection[]>([])
  saving = $state(false)

  constructor(private readonly api: CopiedFilesApi) {}

  canSave = $derived(
    this.sections.length > 0
      && this.sections.every((section) => section.draft.status === 'ready')
      && this.sections.some((section) => section.draft.changes.length > 0 || !section.draft.hasIncludeFile),
  )
  chosenBytes = $derived(this.sections.reduce((total, section) => total + section.draft.chosenBytes, 0))

  show(repositories: readonly CopiedFilesRepository[]): void {
    const known = new Map(this.sections.map((section) => [section.cwd, section]))
    const next = repositories.map((repository) => known.get(repository.cwd) ?? this.#section(repository))
    if (next.length === this.sections.length && next.every((section, index) => section === this.sections[index])) return
    this.sections = next
  }

  async save(): Promise<boolean> {
    this.saving = true
    try {
      const pending = this.sections.filter((section) => section.draft.changes.length > 0 || !section.draft.hasIncludeFile)
      const results = await Promise.all(pending.map((section) => section.draft.save()))
      return results.every(Boolean)
    } finally {
      this.saving = false
    }
  }

  #section(repository: CopiedFilesRepository): CopiedFilesSection {
    const draft = new CopiedFilesDraft(this.api, repository.cwd)
    void draft.load()
    return { ...repository, draft }
  }
}
