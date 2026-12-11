import { z } from 'zod'
import { appAccessSubjectSchema } from './app-deployments'

const publishedAppSlugSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(48)

export const publishedAppMachineRequestSchema = z.strictObject({
  slug: publishedAppSlugSchema,
  env: z.record(z.string().regex(/^[A-Z][A-Z0-9_]{0,127}$/), z.string().max(65536)),
})
export type PublishedAppMachineRequest = z.infer<typeof publishedAppMachineRequestSchema>

export const publishedAppMachineSchema = z.object({ address: z.url() })
export type PublishedAppMachine = z.infer<typeof publishedAppMachineSchema>

export const publishedAppMachineStateSchema = z.object({ exists: z.boolean() })
export type PublishedAppMachineState = z.infer<typeof publishedAppMachineStateSchema>

export const publishedAppAccessRequestSchema = z.strictObject({
  slug: publishedAppSlugSchema,
  address: z.url().max(500).meta({ description: 'The address of the published app. A sign-in goes back only to its origin.' }),
  subjects: z.array(appAccessSubjectSchema).max(200).meta({ description: 'The persons, teams, and organizations that can open the app.' }),
})
export type PublishedAppAccessRequest = z.infer<typeof publishedAppAccessRequestSchema>
