import { z } from 'zod'
import { hostOrganizationSchema, hostOwnerIdentitySchema, machineKindSchema } from './uplink'
import { POLICY_REFUSAL_CODES } from './policy'


export const turnRefusalSchema = z.enum([
  'PERSONAL_HOSTS_NOT_ALLOWED',
  'ORGANIZATION_NOT_ALLOWED',
  'ORGANIZATION_REQUIRED',
  'ORGANIZATION_ACCESS_REFUSED',
  'ORGANIZATION_API_UNAVAILABLE',
  'ORGANIZATION_AUTHORITY_MISSING',
  'WORKSPACE_PREPARING',
  'SESSION_DIVERGED',
  ...POLICY_REFUSAL_CODES,
])
export type TurnRefusal = z.infer<typeof turnRefusalSchema>

export const hostOrganizationsStatusSchema = z.object({
  registered: z.boolean(),
  hostId: z.string().nullable(),
  kind: machineKindSchema,
  owner: hostOwnerIdentitySchema.nullable(),
  organizations: z.array(hostOrganizationSchema.omit({ policy: true, hostPolicy: true })),
  insightsOptIn: z.array(z.string()),
  apiUrl: z.string().nullable(),
  delivery: z.array(z.object({ organizationId: z.string(), pending: z.number().int().nonnegative(), failed: z.number().int().nonnegative() })),
  deliveryError: z.string().nullable(),
})
export type HostOrganizationsStatus = z.infer<typeof hostOrganizationsStatusSchema>

