import { untrack } from 'svelte'
import type { OrganizationPeople } from '../../users/lib/organization-people'
import type { PersonMention } from '@solus/contracts/mentions'
import { sharesStore } from '../../../contexts/sharing/shares.store.svelte'
import { hasOrganization, personCanOpen, scopeDirectory, type MentionScope } from './mentions'
import { NO_MENTIONS, setMentionContext } from './mention-context'

export function provideMentionScope(read: () => MentionScope | null): void {
  setMentionContext({ scope: read, directory: () => mentionDirectory(read()) })
  $effect(() => {
    const scope = read()
    untrack(() => warmMentionSources(scope))
  })
}

export function mentionDirectory(scope: MentionScope | null): OrganizationPeople | null {
  return hasOrganization(scope) ? scopeDirectory(scope, sharesStore.directory) : null
}

export function warmMentionSources(scope: MentionScope | null): void {
  if (!hasOrganization(scope)) return
  void sharesStore.loadDirectory().catch(() => {
  })
  void sharesStore.load(scope.serverId, scope.resource)
}

export function mentionAccess(scope: MentionScope, userId: string): boolean | null {
  return personCanOpen(userId, sharesStore.listFor(scope.serverId, scope.resource), mentionDirectory(scope))
}

export function mentionsWithoutAccess(scope: MentionScope | null, people: readonly PersonMention[]): PersonMention[] {
  if (!hasOrganization(scope)) return []
  return people.filter((person) => mentionAccess(scope, person.userId) === false)
}
