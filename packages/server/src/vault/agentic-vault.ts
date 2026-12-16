import { isAbsolute } from 'node:path'
import { z } from 'zod'
import { VaultClient, clientPath } from '../../vendor/agentic-vault/index'
import { resolveHomePath } from '../platform/paths'

export const vaultRoute = z.string().max(2048).regex(/^(?!\.{1,2}(?:\/|$))[a-zA-Z0-9_.-]{1,128}(?:\/(?!\.{1,2}(?:\/|$))[a-zA-Z0-9_.-]{1,128})*$/)

export interface VaultOperation {
  action: 'list' | 'request' | 'http'
  route?: string
}

export function agenticVaultEnabled(): boolean {
  return isAbsolute(process.env.SOLUS_VAULT_PROFILE ?? '')
}

export async function callAgenticVault(input: VaultOperation, cwd: string, provider: string, signal: AbortSignal, projectId: string | null = null) {
  const profile = process.env.SOLUS_VAULT_PROFILE
  if (!profile || !isAbsolute(profile) || !cwd || signal.aborted) throw new Error('Vault unavailable')
  const clientFile = await clientPath(profile, { cwd: resolveHomePath(cwd), provider, projectId })
  const client = new VaultClient({ directory: profile, clientFile })
  if (input.action === 'list') return client.call({ action: 'list' }, signal)
  return client.call({ action: input.action, route: vaultRoute.parse(input.route) }, signal)
}
