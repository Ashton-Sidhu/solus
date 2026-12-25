import type { LogicalProject, ProjectRef } from '../../../contexts/projects/project-catalog'

export interface FolderChipOption {
  key: string
  label: string
  checkout: ProjectRef
  hostLabel: string | null
}

export function folderChipOptions(
  projects: readonly LogicalProject[],
  selectedHostId: string,
  isOnline: (serverId: string) => boolean,
  hostLabelFor: (serverId: string) => string,
  current: FolderChipOption | null = null,
): FolderChipOption[] {
  const options = projects.flatMap((project): FolderChipOption[] => {
    const online = project.checkouts.filter((checkout) => !checkout.isMissing && isOnline(checkout.serverId))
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
