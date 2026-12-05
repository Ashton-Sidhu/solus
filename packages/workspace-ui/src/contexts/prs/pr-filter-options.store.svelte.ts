



import type { PrFilterChoice, PrFilterField } from '@solus/contracts/providers'
import { mergeFilterChoices } from '@solus/client-core/pr-filter-choices'
import { detached, type ProjectPrs } from './project-prs.svelte'

const SEARCH_DEBOUNCE_MS = 250
const CACHE_LIMIT = 100

export class PrFilterOptionsStore {
  readonly choices = $state<{ [field in PrFilterField]: PrFilterChoice[] }>({ label: [], author: [] })

  private readonly timers = new Map<PrFilterField, ReturnType<typeof setTimeout>>()
  private readonly tokens = { label: 0, author: 0 }
  private readonly cache = new Map<string, Promise<PrFilterChoice[]>>()
  private scopeKey = ''

  constructor(private readonly projects: () => readonly ProjectPrs[]) {}

  search(field: PrFilterField, query: string): void {
    const projects = uniqueRepositories(this.projects())
    const scopeKey = projects.map((project) => project.key).join('\n')
    if (scopeKey !== this.scopeKey) {
      this.scopeKey = scopeKey
      this.choices.label = []
      this.choices.author = []
    }
    clearTimeout(this.timers.get(field))
    const token = ++this.tokens[field]
    this.timers.set(field, setTimeout(() => void this.read(field, query.trim(), projects, token), SEARCH_DEBOUNCE_MS))
  }

  dispose(): void {
    for (const timer of this.timers.values()) clearTimeout(timer)
    this.timers.clear()
  }

  private async read(field: PrFilterField, query: string, projects: ProjectPrs[], token: number): Promise<void> {
    const lists = await Promise.all(projects.map((project) => this.ask(project, field, query).catch(() => [])))
    if (token !== this.tokens[field]) return
    this.choices[field] = mergeFilterChoices(lists)
  }

  private ask(project: ProjectPrs, field: PrFilterField, query: string): Promise<PrFilterChoice[]> {
    const key = `${project.key}\n${field}\n${query}`
    const held = this.cache.get(key)
    if (held) return held
    if (this.cache.size >= CACHE_LIMIT) this.cache.clear()
    const answer = project.hostApi.prFilterOptions(detached(project.hostContext), field, query)
    this.cache.set(key, answer)
    answer.catch(() => this.cache.delete(key))
    return answer
  }
}

function uniqueRepositories(projects: readonly ProjectPrs[]): ProjectPrs[] {
  const seen = new Set<string>()
  return projects.filter((project) => {
    const key = project.repositoryKey ?? project.key
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
