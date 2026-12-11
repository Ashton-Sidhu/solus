import { Listeners } from '../../lib/listeners'
import type { KeyValueStore } from '../../platform/ports'

const KEY = 'solus.mobile.pullRequestHideViewedFiles'

export class HideViewedFilesPreference {
  readonly changes = new Listeners()
  private hidden: boolean

  constructor(private readonly storage: KeyValueStore) {
    this.hidden = storage.getItem(KEY) === 'true'
  }

  current = (): boolean => this.hidden

  set(hidden: boolean): void {
    if (hidden === this.hidden) return
    this.hidden = hidden
    this.storage.setItem(KEY, String(hidden))
    this.changes.notify()
  }
}
