import { z } from 'zod'
import { linearRefSchema } from './vault'

export const vaultKeyRefSchema = linearRefSchema
export type VaultKeyRef = z.infer<typeof vaultKeyRefSchema>
export const vaultKeySaveSchema = z.object({
  ref: vaultKeyRefSchema,
  key: z.string().trim().min(1).max(4096)
}).strict()
export type VaultKeySave = z.infer<typeof vaultKeySaveSchema>

export type VaultKeyStatus =
  | { kind: 'host'; connected: boolean }
  | { kind: 'account' }
  | { kind: 'unavailable' }
