import type { LogicalProject, ProjectRef } from '../../../contexts/projects/project-catalog'

export interface ProjectChipOption {
  key: string
  label: string
  checkout: ProjectRef
  hostLabel: string | null
}

export function projectChipOptions(
  projects: readonly LogicalProject[],
  selectedHostId: string,
  isOnline: (serverId: string) => boolean,
  hostLabelFor: (serverId: string) => string,
  current: ProjectChipOption | null = null,
): ProjectChipOption[] {
  const options = projects.flatMap((project): ProjectChipOption[] => {
    const online = project.checkouts.filter((checkout) => isOnline(checkout.serverId))
    const chosen = online.find((checkout) => checkout.serverId === selectedHostId) ?? online[0]
    if (!chosen) return []
    const checkout = { serverId: chosen.serverId, projectRoot: chosen.projectRoot }
    return [{
      key: project.key,
      label: project.label,
      checkout,
      hostLabel: checkout.serverId !== selectedHostId ? hostLabelFor(checkout.serverId) : null,
    }]
  })
  if (current && !options.some((option) => option.key === current.key)) options.unshift({ ...current })
  return options
}
