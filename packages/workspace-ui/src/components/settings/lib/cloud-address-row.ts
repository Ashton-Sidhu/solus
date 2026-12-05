import type { AccountState } from '@solus/contracts/account-types'
import { cloudAddressChangeRefusalText, cloudUnreachableText, type CloudAddressState } from '@solus/contracts/cloud-address'

export interface CloudAddressRow {
  isEditable: boolean
  lockNote: string | null
  signInError: string | null
}

export function cloudAddressRow(account: AccountState, address: CloudAddressState): CloudAddressRow {
  const signInError = account.kind === 'invalid' && account.reason === 'unreachable' ? cloudUnreachableText(address.origin) : null
  if (address.source === 'environment') return { isEditable: false, lockNote: cloudAddressChangeRefusalText('environment'), signInError }
  if (account.kind === 'signed-in') return { isEditable: false, lockNote: cloudAddressChangeRefusalText('signed-in'), signInError }
  if (account.kind === 'signing-in') return { isEditable: false, lockNote: 'Finish or cancel the sign-in to change the address.', signInError }
  return { isEditable: true, lockNote: null, signInError }
}
