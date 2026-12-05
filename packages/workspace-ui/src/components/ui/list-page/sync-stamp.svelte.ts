export interface SyncStamp {
  readonly at: number | null
}

export function syncStamp(isLoading: () => boolean): SyncStamp {
  let at = $state<number | null>(null)
  let wasLoading = false
  $effect(() => {
    const loading = isLoading()
    if (wasLoading && !loading) at = Date.now()
    wasLoading = loading
  })
  return {
    get at() {
      return at
    },
  }
}
