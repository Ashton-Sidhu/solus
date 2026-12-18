import { settingMatches } from '@solus/client-core/settings-search'
import { settingsDefinitions } from '@solus/client-core/settings-definitions'
import { NOTIFICATION_CHANNEL_COPY, NOTIFICATION_GROUP_COPY } from '@solus/client-core/notifications/presentation'
import { settingsByPage } from './settings-search-data'
import { bindingsForScope } from '../../../lib/keybindings/manifest'
import { KEYBINDING_CATEGORIES, effectiveCombo, matchesQuery, type BindingOverrides } from '../../../lib/keybindings/editing'
import { matchingToolGroups } from './solus-tool-groups'

export function wordsMatch(query: string, words: readonly string[]): boolean {
  return settingMatches(query, { label: words.join(' ') })
}

function rowsForPage(page: string) {
  return Object.entries(settingsByPage).find(([name]) => name === page)?.[1] ?? []
}

const pageDefinitions = new Map<string, Array<{ label: string; description?: string }>>()
for (const [key, definition] of Object.entries(settingsDefinitions)) {
  const page = key.slice(0, key.indexOf('.'))
  const definitions = pageDefinitions.get(page) ?? []
  definitions.push(definition)
  pageDefinitions.set(page, definitions)
}

export function settingsPageMatches(page: string, query: string): boolean {
  if (page === 'notifications') return [...Object.values(NOTIFICATION_CHANNEL_COPY), ...Object.values(NOTIFICATION_GROUP_COPY)].some((row) => settingMatches(query, row))
  if (page === 'account') {
    return ['account', 'cloud', 'organization', 'services', 'policy'].some(
      (subpage) => rowsForPage(subpage).some((item) => settingMatches(query, item)) ||
        (pageDefinitions.get(subpage) ?? []).some((item) => settingMatches(query, item)),
    )
  }
  return rowsForPage(page).some((item) => settingMatches(query, item)) ||
    (pageDefinitions.get(page) ?? []).some((item) => settingMatches(query, item))
}

export function settingsPageQuery(page: string, query: string): string {
  if (page === 'notifications') return query
  if (rowsForPage(page).some((item) => settingMatches(query, item))) return query
  return settingsPageMatches(page, query) ? '' : query
}

export function dataMatches(tab: string, query: string, keybindings: BindingOverrides): boolean {
  if (tab === 'tools') return matchingToolGroups(query).length > 0
  if (tab === 'keybindings') {
    return KEYBINDING_CATEGORIES.some(({ scopes }) =>
      scopes.some((scope) => bindingsForScope(scope).some(([id, def]) => matchesQuery(def, effectiveCombo(id, keybindings), query))))
  }
  return false
}
