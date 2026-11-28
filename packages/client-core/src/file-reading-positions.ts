/** Recent positions are local to this app run. The limit is shared across files and sessions. */
export class FileReadingPositions<T> {
  private readonly entries = new Map<string, T>()

  constructor(private readonly limit = 200) {}

  get(key: string): T | undefined {
    const position = this.entries.get(key)
    if (position !== undefined) this.set(key, position)
    return position
  }

  set(key: string, position: T): void {
    this.entries.delete(key)
    this.entries.set(key, position)
    if (this.entries.size > this.limit) this.entries.delete(this.entries.keys().next().value!)
  }
}
