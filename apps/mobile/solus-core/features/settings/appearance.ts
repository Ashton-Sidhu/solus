import type { PersonalSettings } from '@solus/contracts/settings'
import type { Listeners } from '../../lib/listeners'
import type { PersonalSettingsStore } from './personal-settings'

export type AppearanceMode = PersonalSettings['themeMode']

export const APPEARANCE_MODES: readonly AppearanceMode[] = ['system', 'light', 'dark']

export class AppearancePreference {
  readonly changes: Listeners
  private applied: AppearanceMode | null = null

  constructor(
    private readonly personal: PersonalSettingsStore,
    private readonly apply: (mode: AppearanceMode) => void,
  ) {
    this.changes = personal.changes
    personal.changes.subscribe(() => {
      if (this.applied !== null) this.applySaved()
    })
  }

  current = (): AppearanceMode => this.personal.explicitThemeMode ?? 'system'

  applySaved(): void {
    const mode = this.current()
    if (mode === this.applied) return
    this.applied = mode
    this.apply(mode)
  }

  set(mode: AppearanceMode): void {
    if (mode === this.personal.explicitThemeMode) return
    this.personal.set({ themeMode: mode })
  }
}
