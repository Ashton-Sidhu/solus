import { userKey, type User } from '@solus/contracts/user'
import { GLYPH } from '../../editor/unified-autocomplete/kinds'
import { highlightParts } from '../../editor/unified-autocomplete/rank'
import type { MenuItem, MenuRow } from '../../editor/unified-autocomplete/rows'

const MAX_PEOPLE = 8

function personItem(member: User): MenuItem {
  const key = userKey(member.id)
  return {
    id: `person:${key}`,
    title: member.displayName,
    meta: member.email ?? '',
    when: '',
    icon: GLYPH.person,
    user: member,
    mono: false,
    monoMeta: false,
    token: { kind: 'person', userId: key, name: member.displayName },
  }
}

function matchedParts(title: string, query: string) {
  const needle = query.trim().toLowerCase()
  const start = needle ? ` ${title.toLowerCase()}`.indexOf(` ${needle}`) : -1
  return highlightParts(title, start >= 0 ? [[start, start + needle.length]] : [])
}

export function mentionRows(candidates: readonly User[], query: string, hasPeople: boolean): MenuRow[] {
  if (!hasPeople) return []
  if (candidates.length === 0) {
    return [{
      type: 'deadEnd',
      key: 'no-person',
      title: `No member named ${query}`,
      meta: 'keep typing as plain text',
      icon: GLYPH.person,
      action: 'clear',
    }]
  }
  return [
    { type: 'label', key: 'people', label: 'People', hint: candidates.length > MAX_PEOPLE ? `${MAX_PEOPLE} of ${candidates.length}` : '' },
    ...candidates.slice(0, MAX_PEOPLE).map((member): MenuRow => ({
      type: 'item',
      key: `people:${userKey(member.id)}`,
      item: personItem(member),
      parts: matchedParts(member.displayName, query),
      showKind: false,
    })),
  ]
}
