import type { PrFilter, PrListPage } from '@solus/contracts/providers'
import type { FoundPullRequest } from './picker-records'

const DEBOUNCE_MS = 300
const MIN_QUERY_LENGTH = 2

export interface PullRequestSearchProject {
  serverId: string
  projectRoot: string
  label: string
  query: (filter: PrFilter) => Promise<PrListPage>
}

export class PullRequestSearch {
  results = $state<FoundPullRequest[]>([])
  answeredQuery = $state<string | null>(null)
  loading = $state(false)
  error = $state<string | null>(null)
  private timer: ReturnType<typeof setTimeout> | null = null
  private requestId = 0
  private askedKey: string | null = null

  constructor(private readonly debounceMs = DEBOUNCE_MS) {}

  search(query: string, projects: readonly PullRequestSearchProject[]): void {
    const trimmed = query.trim()
    const hostQuery = trimmed.length < MIN_QUERY_LENGTH ? '' : trimmed
    const key = `${hostQuery}\n${projects.map((project) => `${project.serverId}\0${project.projectRoot}`).join('\n')}`
    if (key === this.askedKey) return
    this.askedKey = key
    const requestId = ++this.requestId
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (!projects.length) {
      this.results = []
      this.answeredQuery = hostQuery
      this.loading = false
      this.error = null
      return
    }
    this.loading = true
    this.timer = setTimeout(() => {
      this.timer = null
      void this.run(requestId, hostQuery, projects)
    }, hostQuery ? this.debounceMs : 0)
  }

  answers(query: string): boolean {
    const trimmed = query.trim()
    return trimmed.length >= MIN_QUERY_LENGTH && this.answeredQuery === trimmed
  }

  reset(): void {
    this.requestId += 1
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.askedKey = null
    this.results = []
    this.answeredQuery = null
    this.loading = false
    this.error = null
  }

  private async run(requestId: number, hostQuery: string, projects: readonly PullRequestSearchProject[]): Promise<void> {
    const filter: PrFilter = hostQuery ? { state: 'all', query: hostQuery } : { state: 'open' }
    const perProject = await Promise.all(projects.map(async (project): Promise<{ found: FoundPullRequest[]; error?: string }> => {
      try {
        const page = await project.query(filter)
        return {
          found: page.items.map((pullRequest) => ({ pullRequest, serverId: project.serverId, projectRoot: project.projectRoot, projectLabel: project.label })),
        }
      } catch (error) {
        return { found: [], error: error instanceof Error ? error.message : String(error) }
      }
    }))
    if (requestId !== this.requestId) return
    this.results = perProject.flatMap((project) => project.found)
    this.answeredQuery = hostQuery
    this.error = perProject.find((project) => project.error)?.error ?? null
    this.loading = false
  }
}
