export class LineSplitter {
  private parts: string[] = []
  private length = 0

  get pendingLength(): number {
    return this.length
  }

  push(chunk: string): string[] {
    const lines: string[] = []
    let cursor = 0
    let newline = chunk.indexOf('\n')
    while (newline !== -1) {
      let line = chunk.slice(cursor, newline)
      if (this.parts.length > 0) {
        const parts = this.parts
        this.parts = []
        this.length = 0
        parts.push(line)
        line = parts.join('')
      }
      line = line.trim()
      if (line) lines.push(line)
      cursor = newline + 1
      newline = chunk.indexOf('\n', cursor)
    }
    if (cursor < chunk.length) {
      const rest = cursor === 0 ? chunk : chunk.slice(cursor)
      this.parts.push(rest)
      this.length += rest.length
    }
    return lines
  }
}
