export interface ProjectRow {
  label: string
  badge: string | undefined
  tooltip: string | undefined
}

export function projectRow(input: { folderName: string; projectName: string | null; hostLabel: string | undefined; isLocalHost: boolean }): ProjectRow {
  const { folderName, projectName, hostLabel, isLocalHost } = input
  const runsOn = hostLabel ? `Runs on ${hostLabel}` : undefined
  const badge = isLocalHost ? undefined : hostLabel
  if (!projectName) return { label: folderName, badge, tooltip: runsOn }
  const tooltip = [`Project ${projectName}`, `Works in ${folderName}`, runsOn].filter(Boolean).join(' · ')
  return { label: projectName, badge, tooltip }
}
