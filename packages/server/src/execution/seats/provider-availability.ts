import { selectedProviderInstance } from '@solus/contracts/provider-instance-models'
import { isInstanceProvider } from '@solus/contracts/provider-instances'
import type { AgentId } from '@solus/contracts/types'
import { resolveProjectRoot } from '../../project-config/project-config'
import { resolveHomePath } from '../../platform/paths'
import { captureActingScope } from '../../connection-credentials/acting-scope'
import { privateProviderInstances } from './provider-instances'

/** Auto must obey the same project enablement as a direct provider selection. */
export function providerAvailableForProject(provider: AgentId, cwd: string): boolean {
  const personKey = captureActingScope()?.personKey
  if (!personKey || !isInstanceProvider(provider)) return true
  const root = cwd ? resolveProjectRoot(resolveHomePath(cwd)) : undefined
  return selectedProviderInstance(privateProviderInstances().snapshot(personKey), provider, root).enabled
}
