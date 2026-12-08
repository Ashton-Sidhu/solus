import type { HostAccountState } from '@solus/contracts/host-account'
import type { HostFact } from './host-facts'
import { isWaitingForSignIn } from './host-availability'

export function hostAccountText(account: HostFact<HostAccountState>, isConnected: boolean): string {
  if (!isConnected) return 'Not connected'
  if (account.state === 'loading') return 'Checking…'
  if (account.state === 'error') return 'This host does not report its account'
  if (isWaitingForSignIn(account.value)) return 'Connected · waiting for your sign-in'
  if (account.value.kind === 'signed-out') return 'Not connected to your account'
  return `Connected as ${account.value.email ?? account.value.displayName ?? account.value.accountId}`
}
