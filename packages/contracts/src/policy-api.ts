



import { z } from 'zod'
import { directoryMemberSchema, organizationRoleSchema } from './uplink'

const documentEnvelope = {
  revision: z.number().int().nonnegative(),
  document: z.unknown(),
  updatedAt: z.number(),
}

export const organizationPolicyResponseSchema = z.object({
  organizationId: z.string().min(1),
  name: z.string(),
  canManage: z.boolean(),
  ...documentEnvelope,
})
export type OrganizationPolicyResponse = z.infer<typeof organizationPolicyResponseSchema>

export const hostPolicySummarySchema = z.object({
  policyId: z.string().min(1),
  name: z.string(),
  ...documentEnvelope,
  hostIds: z.array(z.string().min(1)),
})
export type HostPolicySummary = z.infer<typeof hostPolicySummarySchema>

export const policyHostSchema = z.object({
  hostId: z.string().min(1),
  label: z.string(),
  policyId: z.string().min(1).nullable(),
  hostOwner: z.object({ organizationId: z.string().min(1), name: z.string() }).nullable(),
})
export type PolicyHost = z.infer<typeof policyHostSchema>

export const hostPoliciesResponseSchema = z.object({
  organizationId: z.string().min(1),
  canManage: z.boolean(),
  policies: z.array(hostPolicySummarySchema),
  hosts: z.array(policyHostSchema),
})
export type HostPoliciesResponse = z.infer<typeof hostPoliciesResponseSchema>

export const policyWriteRequestSchema = z.object({
  expectedRevision: z.number().int().nonnegative(),
  document: z.unknown(),
}).strict()
export type PolicyWriteRequest = z.infer<typeof policyWriteRequestSchema>

export const hostPolicyCreateRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  document: z.unknown(),
}).strict()
export type HostPolicyCreateRequest = z.infer<typeof hostPolicyCreateRequestSchema>

export const hostPolicyAssignRequestSchema = z.object({ policyId: z.string().min(1) }).strict()
export type HostPolicyAssignRequest = z.infer<typeof hostPolicyAssignRequestSchema>

export const policyConflictBodySchema = z.object({
  error: z.literal('policy_conflict'),
  revision: z.number().int().nonnegative(),
  document: z.unknown(),
})

export const policyRejectedBodySchema = z.object({
  error: z.enum(['policy_invalid', 'host_owned_by_other_organization']),
  issues: z.array(z.string()),
})

export const organizationPolicyPath = (organizationId: string): string => `/v1/orgs/${encodeURIComponent(organizationId)}/policy`
export const hostPoliciesPath = (organizationId: string): string => `/v1/orgs/${encodeURIComponent(organizationId)}/host-policies`
export const hostPolicyPath = (organizationId: string, policyId: string): string => `${hostPoliciesPath(organizationId)}/${encodeURIComponent(policyId)}`
export const hostPolicyAssignmentPath = (organizationId: string, hostId: string): string => `/v1/orgs/${encodeURIComponent(organizationId)}/hosts/${encodeURIComponent(hostId)}/policy`





export const organizationHostRulesSchema = z.object({
  allowCloudHosts: z.boolean(),
  allowPersonalHosts: z.boolean(),
  defaultPackages: z.array(z.string().min(1)),
  defaultSetupScript: z.string().nullable(),
})
export type OrganizationHostRules = z.infer<typeof organizationHostRulesSchema>

export const INSIGHTS_VISIBILITIES = ['own', 'teams'] as const
export const insightsVisibilitySchema = z.enum(INSIGHTS_VISIBILITIES)
export type InsightsVisibility = z.infer<typeof insightsVisibilitySchema>

export const organizationSettingsResponseSchema = z.object({
  organizationId: z.string().min(1),
  name: z.string(),
  slug: z.string(),
  role: organizationRoleSchema,
  members: z.array(directoryMemberSchema),
  hostRules: organizationHostRulesSchema,
  hostRulesRevision: z.number().int().nonnegative(),
  insightsVisibility: insightsVisibilitySchema,
  administers: z.boolean(),
})
export type OrganizationSettingsResponse = z.infer<typeof organizationSettingsResponseSchema>

export const MAX_ORGANIZATION_NAME_LENGTH = 80

export const organizationSettingsPatchRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_ORGANIZATION_NAME_LENGTH).optional(),
    hostRules: organizationHostRulesSchema.optional(),
    expectedRevision: z.number().int().nonnegative().optional(),
    insightsVisibility: insightsVisibilitySchema.optional(),
  })
  .strict()
  .refine((request) => request.name !== undefined || request.hostRules !== undefined || request.insightsVisibility !== undefined, { message: 'nothing to change' })
  .refine((request) => request.hostRules === undefined || request.expectedRevision !== undefined, { message: 'host rules need the revision they were read at', path: ['expectedRevision'] })
export type OrganizationSettingsPatchRequest = z.infer<typeof organizationSettingsPatchRequestSchema>

export const organizationSettingsPath = (organizationId: string): string => `/v1/orgs/${encodeURIComponent(organizationId)}/settings`
