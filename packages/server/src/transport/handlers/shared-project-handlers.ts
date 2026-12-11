import { sharedProjectDraftSchema } from '@solus/contracts/shared-projects'
import { apiVersionSchema } from '@solus/contracts/api-fields'
import { z } from 'zod'
import type { SolusServer } from '../server'
import type { SharedProjects } from '../../sync/shared-projects/shared-projects'

const projectIdSchema = z.string().min(1).max(200)
const organizationIdSchema = z.string().min(1).max(200)

export function registerSharedProjectHandlers(server: SolusServer, projects: SharedProjects): void {
  server.register('sharedProjectDirectory', async ([organizationId, options], ctx) =>
    projects.directory(projects.readerFor(ctx.principal, organizationIdSchema.parse(organizationId)), { refresh: options?.refresh === true }))
  server.register('sharedProjectCreate', async ([organizationId, draft], ctx) =>
    projects.create(projects.readerFor(ctx.principal, organizationIdSchema.parse(organizationId)), sharedProjectDraftSchema.parse(draft)))
  server.register('sharedProjectUpdate', async ([organizationId, projectId, version, draft], ctx) =>
    projects.update(
      projects.readerFor(ctx.principal, organizationIdSchema.parse(organizationId)),
      projectIdSchema.parse(projectId),
      apiVersionSchema.parse(version),
      sharedProjectDraftSchema.parse(draft),
    ))
  server.register('sharedProjectDelete', async ([organizationId, projectId], ctx) =>
    projects.remove(projects.readerFor(ctx.principal, organizationIdSchema.parse(organizationId)), projectIdSchema.parse(projectId)))
}
