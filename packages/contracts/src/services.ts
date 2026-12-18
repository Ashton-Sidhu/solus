import { z } from 'zod'
import { apiCompleteListSchema, apiDatetimeSchema } from './api-fields'
import { permissionModeSchema } from './settings'
import type { PermissionMode } from './types'
import { hostIdSchema, machineKindSchema } from './uplink'

export const SERVICE_SCOPES = ['runs:write', 'runs:read', 'runs:trace'] as const
export const serviceScopeSchema = z.enum(SERVICE_SCOPES)
export type ServiceScope = z.infer<typeof serviceScopeSchema>

const SERVICE_INSTALLATION_AUDIENCE_PREFIX = 'urn:solus:installation:'

export function serviceInstallationAudience(installationId: string): string {
  return `${SERVICE_INSTALLATION_AUDIENCE_PREFIX}${installationId}`
}

export function installationIdOfAudience(audience: string): string | null {
  if (!audience.startsWith(SERVICE_INSTALLATION_AUDIENCE_PREFIX)) return null
  return serviceInstallationIdSchema.safeParse(audience.slice(SERVICE_INSTALLATION_AUDIENCE_PREFIX.length)).data ?? null
}

export const serviceIdSchema = z.string().regex(/^svc_[0-9a-f]{32}$/)
export const serviceInstallationIdSchema = z.string().regex(/^ins_[0-9a-f]{32}$/)

export const SERVICE_AVAILABILITIES = ['organization', 'public'] as const
export const serviceAvailabilitySchema = z.enum(SERVICE_AVAILABILITIES)
export type ServiceAvailability = z.infer<typeof serviceAvailabilitySchema>

export const SERVICE_NAME_MAX = 80
export const SERVICE_DESCRIPTION_MAX = 500
export const SERVICE_ADDRESS_MAX = 2_048
export const SERVICE_REDIRECT_URIS_MAX = 10

const serviceAddressSchema = z.string().trim().min(1).max(SERVICE_ADDRESS_MAX)

const serviceFields = {
  name: z.string().trim().min(1).max(SERVICE_NAME_MAX),
  description: z.string().trim().max(SERVICE_DESCRIPTION_MAX),
  homepageUrl: serviceAddressSchema.nullable(),
  callbackUrl: serviceAddressSchema.nullable().meta({ description: 'Where Solus Cloud sends the full state of a run (`RunCallback`) when its status changes. A public HTTPS address, or null.' }),
  redirectUris: z.array(serviceAddressSchema).max(SERVICE_REDIRECT_URIS_MAX).meta({ description: 'The addresses to which the consent page can return.' }),
}

export const serviceDraftSchema = z.object(serviceFields).strict()
export type ServiceDraft = z.infer<typeof serviceDraftSchema>

export const updateServiceRequestSchema = serviceDraftSchema.partial()
export type UpdateServiceRequest = z.infer<typeof updateServiceRequestSchema>

export const serviceSchema = z.object({
  id: serviceIdSchema.meta({ description: 'The id of the service. It is also its OAuth `client_id`.' }),
  organizationId: z.string().min(1),
  organizationName: z.string(),
  ...serviceFields,
  availability: serviceAvailabilitySchema,
  callbackFailingSince: apiDatetimeSchema.nullable(),
  previousSigningSecretUntil: apiDatetimeSchema.nullable().meta({ description: 'Until this time a callback also has a signature with the earlier signing secret.' }),
  createdAt: apiDatetimeSchema,
})
export type Service = z.infer<typeof serviceSchema>

export const serviceListSchema = apiCompleteListSchema(serviceSchema)
export type ServiceList = z.infer<typeof serviceListSchema>

const shownSecretSchema = z.string().min(1).meta({ description: 'Solus Cloud shows this secret one time.' })

export const serviceClientSecretSchema = z.object({ clientSecret: shownSecretSchema })
export type ServiceClientSecret = z.infer<typeof serviceClientSecretSchema>

export const serviceSigningSecretSchema = z.object({
  signingSecret: shownSecretSchema,
  previousSigningSecretUntil: apiDatetimeSchema.nullable(),
})
export type ServiceSigningSecret = z.infer<typeof serviceSigningSecretSchema>

export const registeredServiceSchema = z.object({
  service: serviceSchema,
  clientSecret: shownSecretSchema,
  signingSecret: shownSecretSchema,
})
export type RegisteredService = z.infer<typeof registeredServiceSchema>

export const SERVICE_INSTALLATION_PROJECTS_MAX = 100
export const SERVICE_INSTALLATION_HOSTS_MAX = 50

export const serviceInstallationLimitsSchema = z.object({
  maxOpenRuns: z.number().int().min(1).max(100),
  maxRunsPerDay: z.number().int().min(1).max(5_000),
  maxDurationSeconds: z.number().int().min(60).max(86_400),
}).strict()
export type ServiceInstallationLimits = z.infer<typeof serviceInstallationLimitsSchema>

export const serviceNewMachineSchema = z.object({
  size: z.string().min(1).max(100),
  maxMachines: z.number().int().min(1).max(10),
  idleDays: z.number().int().min(1).max(365),
}).strict().meta({ description: 'The cloud machines that Solus can make for the installation. It deletes one after this number of days without work.' })
export type ServiceNewMachine = z.infer<typeof serviceNewMachineSchema>

export const serviceInstallationChoicesSchema = z.object({
  projectIds: z.array(z.string().min(1).max(200)).max(SERVICE_INSTALLATION_PROJECTS_MAX),
  hostIds: z.array(hostIdSchema).max(SERVICE_INSTALLATION_HOSTS_MAX),
  maxPermissionMode: permissionModeSchema,
  canReadTrace: z.boolean(),
  limits: serviceInstallationLimitsSchema,
  newMachine: serviceNewMachineSchema.nullable(),
}).strict()
export type ServiceInstallationChoices = z.infer<typeof serviceInstallationChoicesSchema>

export const updateServiceInstallationRequestSchema = serviceInstallationChoicesSchema.partial()
export type UpdateServiceInstallationRequest = z.infer<typeof updateServiceInstallationRequestSchema>

export const DEFAULT_SERVICE_PERMISSION_MODE: PermissionMode = 'auto'
export const DEFAULT_SERVICE_LIMITS: ServiceInstallationLimits = { maxOpenRuns: 3, maxRunsPerDay: 50, maxDurationSeconds: 3_600 }
export const DEFAULT_SERVICE_MACHINE_DAYS = 30

export const serviceInstallationSchema = z.object({
  id: serviceInstallationIdSchema,
  organizationId: z.string().min(1),
  service: z.object({
    id: serviceIdSchema,
    name: z.string(),
    organizationName: z.string(),
    callbackFailingSince: apiDatetimeSchema.nullable().meta({ description: 'The time from which the callback address of the service does not take the callbacks of Solus. Null when it takes them.' }),
  }),
  sponsor: z.object({ userId: z.string().min(1), name: z.string() }).meta({ description: 'The person for whom the service acts.' }),
  scopes: z.array(serviceScopeSchema),
  projects: z.array(z.object({
    id: z.string().min(1),
    name: z.string().nullable().meta({ description: 'Null when the caller cannot see the project.' }),
  })),
  hosts: z.array(z.object({
    id: hostIdSchema,
    kind: machineKindSchema,
    label: z.string().nullable().meta({ description: 'Null when the caller cannot reach the host.' }),
  })),
  maxPermissionMode: permissionModeSchema,
  canReadTrace: z.boolean(),
  limits: serviceInstallationLimitsSchema,
  newMachine: serviceNewMachineSchema.nullable(),
  isSponsor: z.boolean().meta({ description: 'True when the caller is the sponsor. Only the sponsor can change an installation.' }),
  createdAt: apiDatetimeSchema,
  updatedAt: apiDatetimeSchema,
})
export type ServiceInstallation = z.infer<typeof serviceInstallationSchema>

export const serviceInstallationListSchema = apiCompleteListSchema(serviceInstallationSchema)
export type ServiceInstallationList = z.infer<typeof serviceInstallationListSchema>

export const CALLBACK_FAILS_TEXT = 'The service does not take the callbacks of Solus'

const counted = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`

export function serviceLimitsText({ maxOpenRuns, maxRunsPerDay, maxDurationSeconds }: ServiceInstallationLimits): string {
  return `${counted(maxOpenRuns, 'run')} at one time, ${counted(maxRunsPerDay, 'run')} for each day, ${counted(Math.round(maxDurationSeconds / 60), 'minute')} for each run`
}

export function serviceReachText({ projects, hosts, newMachine }: Pick<ServiceInstallation, 'projects' | 'hosts' | 'newMachine'>): string {
  const reach = [counted(projects.length, 'project'), counted(hosts.length, 'host')]
  if (newMachine) reach.push(`up to ${counted(newMachine.maxMachines, 'new machine')}`)
  return reach.join(', ')
}

export function serviceNamesText(names: readonly (string | null)[]): string {
  const hidden = names.filter((name) => name === null).length
  const shown = names.filter((name) => name !== null)
  if (hidden > 0) shown.push(`${hidden} that you cannot see`)
  return shown.join(', ') || 'None'
}
