import { agentForProject } from '@solus/contracts/provider-instance-models'
import type { AgentMetadata } from '@solus/contracts/types'

const READ_TIMEOUT_MS = 2_500

/** `null` while the host has not reported its providers yet. */
export function runsAnyProvider(agents: readonly AgentMetadata[] | null | undefined, cwd?: string): boolean | null {
  if (!agents?.length) return null
  return agents.some((agent) => agentForProject(agent, cwd).available === true)
}

function within<T>(read: Promise<T>, timeoutMs: number): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), timeoutMs)
    read.then(resolve, () => resolve(null)).finally(() => clearTimeout(timer))
  })
}

/**
 * Keeps the default checkout (the first target) unless its host is known to run no provider,
 * a provider counting only when it is installed, enabled, and signed in. Then the first other
 * checkout whose host does run one wins. A host that does not answer in time never moves work.
 */
export async function checkoutWithProvider<T extends { readonly hostId: string; readonly path?: string }>(
  targets: readonly T[],
  readAgents: (hostId: string) => Promise<readonly AgentMetadata[] | null | undefined>,
  timeoutMs = READ_TIMEOUT_MS,
): Promise<T | undefined> {
  const [initial, ...others] = targets
  if (!initial || others.length === 0) return initial
  const runs = async (target: T) => runsAnyProvider(await within(readAgents(target.hostId), timeoutMs), target.path)
  if (await runs(initial) !== false) return initial
  const results = await Promise.all(others.map(runs))
  return others.find((_, index) => results[index] === true) ?? initial
}
