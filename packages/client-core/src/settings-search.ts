export interface SettingCopy {
  label: string
  description?: string
}

export interface SearchableSetting extends SettingCopy {
  keywords?: readonly string[]
}

export function settingMatches(query: string, setting: SearchableSetting): boolean {
  const text = [setting.label, setting.description ?? '', ...(setting.keywords ?? [])].join(' ').toLowerCase()
  return query.trim().toLowerCase().split(/\s+/).every((term) => text.includes(term))
}

export function settingVisible(query: string, items: readonly (SearchableSetting & { id: string })[], settingId: string): boolean {
  const item = items.find((candidate) => candidate.id === settingId)
  if (!item) throw new Error(`Missing setting definition: ${settingId}`)
  return settingMatches(query, item)
}
