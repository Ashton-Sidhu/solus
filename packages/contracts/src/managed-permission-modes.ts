import { AGENT_LABELS, PERMISSION_MODES, type AgentId, type AgentMetadata, type PermissionMode } from './types'

type Capabilities = AgentMetadata['capabilities']

export function managedPermissionMode(mode: PermissionMode, managed: readonly PermissionMode[] | undefined): PermissionMode {
  if (!managed?.length || managed.includes(mode)) return mode
  if (managed.includes('supervised')) return 'supervised'
  return PERMISSION_MODES.find((candidate) => managed.includes(candidate)) ?? mode
}

export function managedModeDenial(provider: AgentId, capabilities: Capabilities, mode: PermissionMode): string | null {
  const managed = capabilities?.managedPermissionModes
  if (!managed?.length || managed.includes(mode)) return null
  return `Your organization's ${AGENT_LABELS[provider]} requirements do not allow this mode.`
}
