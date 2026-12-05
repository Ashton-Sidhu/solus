


const SEARCH_DEBOUNCE_MS = 250
const MIN_QUERY_LENGTH = 2

export class ProviderTaskSearch<T extends { id: string }> {
  results = $state.raw<T[]>([])
  searching = $state(false)
  error = $state<string | null>(null)

  private timer: ReturnType<typeof setTimeout> | null = null
  private generation = 0

  constructor(private readonly search: (query: string) => Promise<T[]>) {}

  request(query: string): void {
    this.cancel()
    const text = query.trim()
    if (text.length < MIN_QUERY_LENGTH) {
      this.results = []
      return
    }
    const generation = this.generation
    this.searching = true
    this.timer = setTimeout(() => {
      this.timer = null
      void this.ask(text, generation)
    }, SEARCH_DEBOUNCE_MS)
  }

  private async ask(text: string, generation: number): Promise<void> {
    try {
      const results = await this.search(text)
      if (generation !== this.generation) return
      this.results = results
    } catch (error) {
      if (generation !== this.generation) return
      this.results = []
      this.error = error instanceof Error ? error.message : String(error)
    }
    this.searching = false
  }

  cancel(): void {
    this.generation++
    if (this.timer !== null) clearTimeout(this.timer)
    this.timer = null
    this.searching = false
    this.error = null
  }
}

export function tasksOnlyFound<T extends { id: string }>(found: readonly T[], listed: readonly { id: string }[]): T[] {
  const listedIds = new Set(listed.map((task) => task.id))
  return found.filter((task) => !listedIds.has(task.id))
}

