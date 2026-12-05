import { hostCatalog } from "@solus/client-core/host-catalog"
import type { AddWay } from "../fleet/lib/fleet-model"

export type HostPageTab = "overview" | "resources" | "git" | "providers" | "environment"

class ConnectionsNav {
  hostId = $state<string | null>(null)

  tab = $state("overview")

  isAdding = $state(false)

  addWay = $state<AddWay | null>(null)

  constructor() {
    hostCatalog.onForgotten((server) => {
      if (server.id === this.hostId) this.back()
    })
  }

  get isOnPage(): boolean {
    return this.hostId !== null || this.isAdding
  }

  open(hostId: string, tab: HostPageTab = "overview"): void {
    this.tab = tab
    this.isAdding = false
    this.hostId = hostId
  }

  openAdd(way: AddWay | null = null): void {
    this.hostId = null
    this.addWay = way
    this.isAdding = true
  }

  back(): void {
    this.hostId = null
    this.isAdding = false
    this.addWay = null
  }
}

export const connectionsNav = new ConnectionsNav()
