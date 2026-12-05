
import type { PersonalSettings } from '@solus/contracts/settings'
import { toasts } from '../../../../lib/toasts'

type TaskSourceConfig = Pick<PersonalSettings, 'issueSources'>

interface IssueSourceSettings {
  setPersonal(key: 'issueSources', value: PersonalSettings['issueSources']): boolean
}

export function saveTaskSources(settings: IssueSourceSettings, patch: TaskSourceConfig | null): boolean {
  if (!patch) return false
  const isSaved = settings.setPersonal('issueSources', $state.snapshot(patch.issueSources))
  if (!isSaved) toasts.error("Couldn't save the issue sources", { description: 'Solus refused the change.' })
  return isSaved
}
