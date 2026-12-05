
import { z } from 'zod'
import { hostIdentityKeySchema } from './host-identity'
import { hostRouteSchema } from './host-routes'

export const HOST_LIST_MAX_ENTRIES = 500
export const HOST_LIST_MAX_BYTES = 512 * 1024
export const HOST_LIST_SCHEMA_VERSION = 1
export const HOST_LABEL_MAX_LENGTH = 200

export const hostListingSchema = z.object({
  id: z.string().min(1).max(200),
  label: z.string().max(HOST_LABEL_MAX_LENGTH),
  hasUserLabel: z.boolean().optional(),
  installationId: z.string().min(1).max(200),
  os: z.enum(['macos', 'windows', 'linux']).optional(),
  routes: z.array(hostRouteSchema).max(32),
  identityKey: hostIdentityKeySchema.optional(),
  lastConnected: z.number().int().nonnegative(),
}).strict().refine((listing) => listing.id === listing.installationId, { message: 'A host listing is named by its installation id.', path: ['id'] })
export type HostListing = z.infer<typeof hostListingSchema>

export const hostListWriteModeSchema = z.enum(['rename', 'keep-label'])
export type HostListWriteMode = z.infer<typeof hostListWriteModeSchema>

export const hostListKeySchema = z.string().min(1).max(200)
export const hostListSchema = z.record(hostListKeySchema, hostListingSchema)
export type HostList = z.infer<typeof hostListSchema>

export function hostListByteLength(list: HostList): number {
  return new TextEncoder().encode(JSON.stringify(list)).byteLength
}

export const HOST_LIST_PATH = '/v1/account/hosts'

export const accountHostListResponseSchema = z.object({
  schemaVersion: z.literal(HOST_LIST_SCHEMA_VERSION),
  generation: z.number().int().nonnegative(),
  revision: z.number().int().positive().nullable(),
  hosts: hostListSchema,
  updatedAt: z.number().nullable(),
})
export type AccountHostListResponse = z.infer<typeof accountHostListResponseSchema>

export const accountHostListPatchRequestSchema = z.object({
  generation: z.number().int().nonnegative(),
  expectedRevision: z.number().int().positive().nullable(),
  set: hostListSchema,
  reset: z.array(hostListKeySchema).max(HOST_LIST_MAX_ENTRIES).default([]),
}).strict()
export type AccountHostListPatchRequest = z.input<typeof accountHostListPatchRequestSchema>

export const accountHostListConflictBodySchema = z.object({
  error: z.enum(['host_list_conflict', 'host_list_generation_changed']),
  current: accountHostListResponseSchema,
})
