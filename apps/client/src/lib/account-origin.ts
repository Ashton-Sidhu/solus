import { ACCOUNT_SHELL, shellIdentitySchema } from '@solus/contracts/account-web'
import type { AccountIdentity } from '@solus/contracts/auth/clients'
import { accountResponseSchema, directoryResponseSchema, type AccountResponse, type DirectoryResponse } from '@solus/contracts/uplink'
import type { z } from 'zod'

export interface AccountOriginShell {
  signedIn: { identity: AccountIdentity; signedInAt: number } | undefined
  directory: DirectoryResponse | undefined
  account: AccountResponse | undefined
  settingsJson: string | undefined
}

function dataBlockText(page: Pick<Document, 'querySelector'>, id: string): string | undefined {
  return page.querySelector(`script#${id}`)?.textContent || undefined
}

function dataBlock<T>(page: Pick<Document, 'querySelector'>, id: string, schema: z.ZodType<T>): T | undefined {
  const text = dataBlockText(page, id)
  try {
    const parsed = schema.safeParse(text ? JSON.parse(text) : null)
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

export function accountOriginShell(page: Pick<Document, 'querySelector'>): AccountOriginShell | null {
  if (!page.querySelector(`meta[name="${ACCOUNT_SHELL.marker}"]`)) return null
  return {
    signedIn: dataBlock(page, ACCOUNT_SHELL.identity, shellIdentitySchema),
    directory: dataBlock(page, ACCOUNT_SHELL.directory, directoryResponseSchema),
    account: dataBlock(page, ACCOUNT_SHELL.account, accountResponseSchema),
    settingsJson: dataBlockText(page, ACCOUNT_SHELL.settings),
  }
}
