export type PickerScope =
  | { kind: 'current' }
  | { kind: 'all' }
  | { kind: 'project'; projectKey: string }

export function resolvePickerScope(
  scope: PickerScope,
  currentProjectKey: string | null,
): string | null {
  if (scope.kind === 'all') return null
  if (scope.kind === 'project') return scope.projectKey
  return currentProjectKey
}

export function scopeForChoice(
  projectKey: string | null,
  currentProjectKey: string | null,
): PickerScope {
  if (projectKey === null) return { kind: 'all' }
  if (projectKey === currentProjectKey) return { kind: 'current' }
  return { kind: 'project', projectKey }
}

export function pickerProjectKeys(
  currentProjectKey: string | null,
  knownProjectKeys: Iterable<string>,
): string[] {
  const keys = new Set<string>()
  if (currentProjectKey) keys.add(currentProjectKey)
  for (const projectKey of knownProjectKeys) keys.add(projectKey)
  return [...keys]
}
