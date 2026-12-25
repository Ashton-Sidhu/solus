class McpPageRequest {
  isAddServerAsked = $state(false)
  view = $state<'found' | 'startup' | null>(null)
  private addServerSource = ''

  askAddServer(source = ''): void {
    this.addServerSource = source
    this.isAddServerAsked = true
  }

  takeAddServer(): { source: string } | null {
    if (!this.isAddServerAsked) return null
    this.isAddServerAsked = false
    const source = this.addServerSource
    this.addServerSource = ''
    return { source }
  }
}

export const mcpPageRequest = new McpPageRequest()
