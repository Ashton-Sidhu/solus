class SettingsHost {
  serverId = $state('')
  isAllServers = $state(true)
  hasPickedAllServers = $state(false)

  pick(serverId: string | null): void {
    this.hasPickedAllServers = serverId === null
    if (serverId === null) {
      this.isAllServers = true
      return
    }
    this.serverId = serverId
    this.isAllServers = false
  }
}

export const settingsHost = new SettingsHost()
