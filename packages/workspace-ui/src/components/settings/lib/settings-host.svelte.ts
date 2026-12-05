class SettingsHost {
  serverId = $state('')
  isAllServers = $state(true)

  pick(serverId: string | null): void {
    if (serverId === null) {
      this.isAllServers = true
      return
    }
    this.serverId = serverId
    this.isAllServers = false
  }
}

export const settingsHost = new SettingsHost()
