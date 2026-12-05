import type { AppWindowRequest } from '@solus/contracts/app-shortcuts'
import { parseAppLinkAction, type AppLinkAction } from '@solus/contracts/app-shortcut-links'
import type { AppShortcutRecords } from './app-shortcut-records'

export function appLinkActionIn(launchArguments: readonly string[]): AppLinkAction | null {
  for (const argument of launchArguments) {
    const action = parseAppLinkAction(argument)
    if (action) return action
  }
  return null
}

export const MAX_WAITING_APP_LINKS = 4

export function queueAppLink(waiting: AppLinkAction[], action: AppLinkAction): boolean {
  const key = JSON.stringify(action)
  if (waiting.length >= MAX_WAITING_APP_LINKS || waiting.some((queued) => JSON.stringify(queued) === key)) return false
  waiting.push(action)
  return true
}

export function appWindowRequestFor(action: AppLinkAction, records: Pick<AppShortcutRecords, 'find'>): AppWindowRequest {
  const record = records.find(action.target)
  const linkName = action.kind === 'add-shortcut' ? action.name : null
  const request: AppWindowRequest = { ...action.target, name: record?.name ?? linkName ?? '' }
  if (action.kind === 'add-shortcut' && !record) request.offer = action.offer
  return request
}
