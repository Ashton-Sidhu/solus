export class CachedField<T> {
  private value: T | undefined
  private fetchedAt = 0
  private inFlight: Promise<T> | null = null

  constructor(
    private readonly ttlMs: number,
    private readonly accept: (previous: T | undefined, next: T) => T = (_previous, next) => next,
  ) {}

  async read(load: () => Promise<T>, opts: { force?: boolean } = {}): Promise<T> {
    const current = opts.force ? undefined : this.fresh()
    if (current !== undefined) return current
    if (this.inFlight) return this.inFlight

    const flight = load()
      .then((value) => this.seed(value))
      .finally(() => {
        if (this.inFlight === flight) this.inFlight = null
      })
    this.inFlight = flight
    return flight
  }

  seed(value: T): T {
    this.value = this.accept(this.value, value)
    this.fetchedAt = Date.now()
    return this.value
  }

  fresh(): T | undefined {
    return Date.now() - this.fetchedAt < this.ttlMs ? this.value : undefined
  }

  peek(): T | undefined {
    return this.value
  }

  clear(): void {
    this.fetchedAt = 0
  }
}
