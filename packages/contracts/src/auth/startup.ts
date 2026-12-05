import { z } from 'zod'
import { accountResponseSchema, directoryResponseSchema } from '../uplink'
import { accountSettingsResponseSchema } from '../settings'

export const accountStartupSchema = z.object({
  account: accountResponseSchema,
  settings: accountSettingsResponseSchema,
  directory: directoryResponseSchema.optional(),
})
export type AccountStartup = z.infer<typeof accountStartupSchema>
