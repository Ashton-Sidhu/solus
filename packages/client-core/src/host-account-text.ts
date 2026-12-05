import type { HostAccountState } from '@solus/contracts/host-account'
import type { HostFact } from './host-facts'

export function hostAccountText(account: HostFact<HostAccountState>, isConnected: boolean): string {
  if (!isConnected) return 'Not connected'
  if (account.state === 'loading') return 'Checking…'
  if (account.state === 'error') return 'This host does not report its account'
  if (account.value.kind === 'signed-out') return 'Not signed in'
  return `Signed in as ${account.value.email ?? account.value.displayName ?? account.value.accountId}`
}
