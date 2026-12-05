export interface LinkedPrNavigationInput {
  taskServerId: string | null
  taskProjectDirectory?: string | null
  linkProjectDirectory: string
}

export interface LinkedPrNavigationTarget {
  serverId?: string
  projectDirectory?: string
}

export function linkedPrNavigationTarget(
  input: LinkedPrNavigationInput,
): LinkedPrNavigationTarget {
  const projectDirectory = input.taskProjectDirectory?.trim()
    || input.linkProjectDirectory.trim()
    || undefined
  const target: LinkedPrNavigationTarget = {}
  if (input.taskServerId) target.serverId = input.taskServerId
  if (projectDirectory) target.projectDirectory = projectDirectory
  return target
}
