export interface LabelOption {
  name: string
  color?: string
}

export function labelPickerOptions(
  labels: LabelOption[],
  candidates: LabelOption[],
  query: string,
): LabelOption[] {
  const byName = new Map<string, LabelOption>()
  for (const option of [...labels, ...candidates]) {
    const name = option.name.trim()
    if (!name) continue
    const key = name.toLowerCase()
    if (!byName.has(key)) byName.set(key, { ...option, name })
  }
  const needle = query.trim().toLowerCase()
  return [...byName.values()]
    .filter((option) => !needle || option.name.toLowerCase().includes(needle))
    .sort((a, b) => a.name.localeCompare(b.name))
}

export function canCreateLabel(
  labels: LabelOption[],
  candidates: LabelOption[],
  query: string,
): boolean {
  const name = query.trim().toLowerCase()
  if (!name) return false
  return ![...labels, ...candidates].some((option) => option.name.trim().toLowerCase() === name)
}

export function toggleLabelName(names: string[], name: string, checked: boolean): string[] {
  const trimmed = name.trim()
  const key = trimmed.toLowerCase()
  const has = names.some((current) => current.toLowerCase() === key)
  if (checked) return has || !trimmed ? names : [...names, trimmed]
  return names.filter((current) => current.toLowerCase() !== key)
}
