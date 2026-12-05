export interface ProjectRow {
  label: string
  badge: string | undefined
  tooltip: string | undefined
}

export function projectRow(input: { projectName: string; codebaseName: string | null; hostLabel: string | undefined; isLocalHost: boolean }): ProjectRow {
  const { projectName, codebaseName, hostLabel, isLocalHost } = input
  const runsOn = hostLabel ? `Runs on ${hostLabel}` : undefined
  const badge = isLocalHost ? undefined : hostLabel
  if (!codebaseName) return { label: projectName, badge, tooltip: runsOn }
  const tooltip = [`Codebase ${codebaseName}`, `Works in ${projectName}`, runsOn].filter(Boolean).join(' · ')
  return { label: codebaseName, badge, tooltip }
}
