
const LEASE_TTL_MS = 20_000

export class ActivityLeases {
  private foregroundByClient = new Map<string, number>()
  private lastForeground: number | null = null

  report(clientId: string, foreground: boolean, now = Date.now()): boolean {
    const leasedAt = this.foregroundByClient.get(clientId)
    const wasForeground = leasedAt !== undefined && now - leasedAt <= LEASE_TTL_MS
    if (foreground) {
      this.foregroundByClient.set(clientId, now)
      this.lastForeground = now
    } else {
      this.foregroundByClient.delete(clientId)
    }
    return foreground && !wasForeground
  }

  lastForegroundAt(): number | null {
    return this.lastForeground
  }

  drop(clientId: string): void {
    this.foregroundByClient.delete(clientId)
  }

  hasForegroundLease(now = Date.now()): boolean {
    for (const [clientId, leasedAt] of this.foregroundByClient) {
      if (now - leasedAt <= LEASE_TTL_MS) return true
      this.foregroundByClient.delete(clientId)
    }
    return false
  }
}

export const activityLeases = new ActivityLeases()
