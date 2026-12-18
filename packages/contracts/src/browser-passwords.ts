import { z } from 'zod'

const account = z.string().trim().min(1).max(512)
export const browserPasswordSchema = z.object({
  browserPageId: z.string().min(1).max(128),
  origin: z.string().max(2048),
  action: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('list') }),
    z.object({ kind: z.literal('save'), account, password: z.string().min(1).max(4096) }),
    z.object({ kind: z.literal('link'), account, itemId: z.string().min(1).max(128) }),
    z.object({ kind: z.literal('generate'), account }),
    z.object({ kind: z.literal('fill'), account }),
    z.object({ kind: z.literal('remove'), account }),
    z.object({ kind: z.literal('never'), enabled: z.boolean() }),
  ]),
})

export type BrowserPasswordRequest = z.infer<typeof browserPasswordSchema>
export type PasswordAction = BrowserPasswordRequest['action']
export interface BrowserAccounts {
  accounts: string[]
  never: boolean
  message?: string
}

export function loginOrigin(address: string): string | null {
  try {
    const url = new URL(address)
    if (url.username || url.password) return null
    return url.protocol === 'https:' ? url.origin : null
  } catch {
    return null
  }
}
