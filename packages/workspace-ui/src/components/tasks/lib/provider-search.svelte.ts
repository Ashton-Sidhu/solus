import type { TaskInvolvement } from '@solus/contracts/task-data'
import type { Issue } from '../../../contexts/tasks/task.svelte'
import type { IssuesStore } from '../../../contexts/tasks/tasks.store.svelte'

const PROVIDER_SEARCH_DEBOUNCE_MS = 350

export class ProviderTaskSearch {
  results = $state<Issue[]>([])
  query = $state('')
  involvement = $state<TaskInvolvement>('all')
  searching = $state(false)
  error = $state<string | null>(null)

  #timer: ReturnType<typeof setTimeout> | null = null
  #generation = 0
  #scope = ''

  constructor(private readonly store: IssuesStore) {}

  request(query: string, involvement: TaskInvolvement = 'all', scope = ''): void {
    if (scope !== this.#scope) { this.clear(); this.#scope = scope }
    const trimmed = query.trim()
    if (this.#timer) clearTimeout(this.#timer)
    if (!trimmed && involvement === 'all') {
      this.clear()
      return
    }
    if (trimmed === this.query && involvement === this.involvement) {
      this.#generation++
      this.searching = false
      return
    }
    const generation = ++this.#generation
    this.searching = true
    this.#timer = setTimeout(() => {
      this.#timer = null
      void this.#search(trimmed, generation, involvement)
    }, PROVIDER_SEARCH_DEBOUNCE_MS)
  }

  async #search(query: string, generation: number, involvement: TaskInvolvement): Promise<void> {
    let results: Issue[] = []
    let failure: string | null = null
    try {
      results = await this.store.search(query, involvement)
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error)
    }
    if (generation !== this.#generation) return
    this.results = results
    this.query = query
    this.involvement = involvement
    this.error = failure
    this.searching = false
  }

  clear(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
    this.#generation++
    this.results = []
    this.query = ''
    this.involvement = 'all'
    this.error = null
    this.searching = false
  }
}
