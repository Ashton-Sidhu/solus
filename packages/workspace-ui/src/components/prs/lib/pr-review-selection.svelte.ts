import type { PullRequest } from '@solus/contracts/providers'
import { SvelteSet } from 'svelte/reactivity'

export interface PrReviewSelectionSource {
  rows: () => PullRequest[]
  keyOf: (pr: PullRequest) => string
  projectOf: (pr: PullRequest) => string
}

export class PrReviewSelection {
  readonly keys = new SvelteSet<string>()

  constructor(private readonly source: PrReviewSelectionSource) {}

  readonly selected = $derived.by(() => this.source.rows().filter((pr) => this.keys.has(this.source.keyOf(pr))))
  readonly spansProjects = $derived.by(() => new Set(this.selected.map((pr) => this.source.projectOf(pr))).size > 1)
  readonly guideEligible = $derived.by(() => this.selected.filter((pr) => pr.state === 'open' && !pr.draft))

  toggle(pr: PullRequest): void {
    const key = this.source.keyOf(pr)
    if (this.keys.has(key)) this.keys.delete(key)
    else this.keys.add(key)
  }

  clear(): void {
    this.keys.clear()
  }
}
