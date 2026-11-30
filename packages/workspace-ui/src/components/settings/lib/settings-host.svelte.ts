/**
 * The host scope of Settings (docs/plans/settings-scope.md): all servers, or
 * the one server the person picked. Held outside the page so another surface,
 * such as a host's Connections page, can open a tab on one server. A page that
 * needs one server shows the picked one, else the host of the current session
 * (docs/plans/settings-sync-hosts.md decision 7).
 */
class SettingsHost {
  /** The server the person picked; empty until they pick one. */
  serverId = $state('')
  /** Host settings show every server until the person picks one. */
  isAllServers = $state(true)

  /** One server, or all of them (null). */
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
