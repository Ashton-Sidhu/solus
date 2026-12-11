import { unsavedText } from '../../code-editor/lib/unsaved-drafts.svelte'
import { unsavedPrompts } from '../prompt-list/lib/unsaved-prompts.svelte'

export const SETTINGS_DRAFTS = 'settings/'

export const SETTING_NOT_SAVED = 'Solus could not save this text. It is too long, or your settings are full.'

export function savedOrProblem(isSaved: boolean): string | null {
  return isSaved ? null : SETTING_NOT_SAVED
}

export function unsavedSettingLabels(): string[] {
  return [...unsavedText.labelsUnder(SETTINGS_DRAFTS), ...unsavedPrompts.labelsUnder(SETTINGS_DRAFTS)]
}

export function dropUnsavedSettings(): void {
  unsavedText.dropUnder(SETTINGS_DRAFTS)
  unsavedPrompts.dropUnder(SETTINGS_DRAFTS)
}
