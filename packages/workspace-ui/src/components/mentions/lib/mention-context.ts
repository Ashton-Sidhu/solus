import { getContext, setContext } from 'svelte'
import type { OrganizationPeople } from '../../users/lib/organization-people'
import type { MentionScope } from './mentions'

export interface MentionContext {
  scope: () => MentionScope | null
  directory: () => OrganizationPeople | null
}

const KEY = Symbol('mention-context')

export const NO_MENTIONS: MentionContext = { scope: () => null, directory: () => null }

export function setMentionContext(context: MentionContext): void {
  setContext(KEY, context)
}

export function getMentionContext(): MentionContext {
  return getContext<MentionContext | undefined>(KEY) ?? NO_MENTIONS
}
