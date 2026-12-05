import { NEW_CHAT_DIRECTORY, isChat } from '@solus/contracts/chat'
import type { Automation } from '@solus/contracts/types'
import type { ProjectPageScope } from '../../../contexts/projects/project-catalog'
import { CHAT_LABEL } from '../../../lib/paths'
import type { ListProjectOption } from '../../ui/list-page/list-page'

export function automationProjectKey(
  cwd: string,
  serverId: string | null,
  projectKeyFor: (serverId: string, path: string) => string,
): string {
  if (isChat(cwd)) return NEW_CHAT_DIRECTORY
  return serverId ? projectKeyFor(serverId, cwd) : cwd
}

export function automationProjectOptions(
  automationKeys: Iterable<string>,
  otherProjectKeys: Iterable<string>,
  optionsFor: (projectKeys: Iterable<string>) => ListProjectOption[],
): ListProjectOption[] {
  const automated = new Set(automationKeys)
  const keys = new Set([...automated, ...otherProjectKeys])
  const hasChat = keys.delete(NEW_CHAT_DIRECTORY)
  const options = optionsFor(keys)
  if (hasChat) {
    options.push({ key: NEW_CHAT_DIRECTORY, projectKey: NEW_CHAT_DIRECTORY, serverId: '', label: CHAT_LABEL, available: true })
  }
  for (const option of options) option.removable = !automated.has(option.key)
  return options.sort((a, b) => a.label.localeCompare(b.label))
}

export function automationsInScope(
  automations: Automation[],
  scope: ProjectPageScope,
  projectKeyOf: (automation: Automation) => string,
): Automation[] {
  if (scope.kind === 'all') return automations
  return automations.filter((automation) => projectKeyOf(automation) === scope.key)
}
