



import { z } from 'zod'
import { apiDatetimeSchema, apiCompleteListSchema, apiVersionSchema } from './api-fields'
import { organizationRoleSchema } from './uplink'

export const policyDocumentValueSchema = z.unknown().meta({ $ref: '#/components/schemas/PolicyDocument' })

const documentEnvelope = {
  version: apiVersionSchema,
  document: policyDocumentValueSchema,
  updatedAt: apiDatetimeSchema,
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

export const hostPolicyListSchema = apiCompleteListSchema(hostPolicySummarySchema)
export type HostPolicyList = z.infer<typeof hostPolicyListSchema>
export const policyHostListSchema = apiCompleteListSchema(policyHostSchema)
export type PolicyHostList = z.infer<typeof policyHostListSchema>

export const policyWriteRequestSchema = z.object({
  document: policyDocumentValueSchema,
}).strict()
export type PolicyWriteRequest = z.infer<typeof policyWriteRequestSchema>

export const hostPolicyCreateRequestSchema = z.object({
  name: z.string().trim().min(1).max(120),
  document: policyDocumentValueSchema,
}).strict()
export type HostPolicyCreateRequest = z.infer<typeof hostPolicyCreateRequestSchema>

export const hostPolicyAssignRequestSchema = z.object({ policyId: z.string().min(1) }).strict()
export type HostPolicyAssignRequest = z.infer<typeof hostPolicyAssignRequestSchema>

export const organizationHostRulesSchema = z.object({
  allowsCloudHosts: z.boolean(),
  defaultPackages: z.array(z.string().min(1)),
  defaultSetupScript: z.string().nullable(),
})
export type OrganizationHostRules = z.infer<typeof organizationHostRulesSchema>

export const INSIGHTS_VISIBILITIES = ['own', 'teams'] as const
export const insightsVisibilitySchema = z.enum(INSIGHTS_VISIBILITIES)
export type InsightsVisibility = z.infer<typeof insightsVisibilitySchema>

export const organizationResponseSchema = z.object({
  organizationId: z.string().min(1),
  version: apiVersionSchema,
  name: z.string(),
  slug: z.string(),
  role: organizationRoleSchema,
  hostRules: organizationHostRulesSchema,
  insightsVisibility: insightsVisibilitySchema,
  administers: z.boolean(),
})
export type OrganizationResponse = z.infer<typeof organizationResponseSchema>

export const MAX_ORGANIZATION_NAME_LENGTH = 80

export const updateOrganizationRequestSchema = z
  .object({
    name: z.string().trim().min(1).max(MAX_ORGANIZATION_NAME_LENGTH).optional(),
    hostRules: organizationHostRulesSchema.optional(),
    insightsVisibility: insightsVisibilitySchema.optional(),
  })
  .strict()
  .refine((request) => request.name !== undefined || request.hostRules !== undefined || request.insightsVisibility !== undefined, { message: 'nothing to change' })
export type UpdateOrganizationRequest = z.infer<typeof updateOrganizationRequestSchema>
