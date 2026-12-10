
import type { PersonalSettings } from '@solus/contracts/settings'
import { MAX_ISSUE_SOURCES, issueSourceKey, type IssueSource } from '@solus/contracts/task-sources'
import { toasts } from '../../../../lib/toasts'
import { withTaskSource } from './task-source-setup'

type TaskSourceConfig = Pick<PersonalSettings, 'issueSources'>

export interface IssueSourceSettings {
  readonly issueSources: PersonalSettings['issueSources']
  setPersonal(key: 'issueSources', value: PersonalSettings['issueSources']): boolean
}

export function saveTaskSources(settings: IssueSourceSettings, patch: TaskSourceConfig | null): boolean {
  if (!patch) return false
  const isSaved = settings.setPersonal('issueSources', $state.snapshot(patch.issueSources))
  if (!isSaved) toasts.error("Couldn't save the issue sources", { description: 'Solus refused the change.' })
  return isSaved
}

export function addToYourIssues(settings: IssueSourceSettings, source: IssueSource): boolean {
  const sourceKey = issueSourceKey(source)
  if (settings.issueSources.some((held) => issueSourceKey(held) === sourceKey)) return true
  const patch = withTaskSource({ issueSources: settings.issueSources }, $state.snapshot(source))
  if (patch) return saveTaskSources(settings, patch)
  toasts.error("Couldn't add the source to your issues", { description: `You have ${MAX_ISSUE_SOURCES} issue sources, which is the limit. Remove one on the Issues page first.` })
  return false
}
