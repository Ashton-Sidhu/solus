import { projectSetUpRequestSchema } from '@solus/contracts/shared-projects'
import { setUpProject } from '../../execution/projects/project-set-up'
import type { PrepareDispatchCheckout } from '../../execution/sessions/dispatch-repository'
import { listProjects } from '../../project-config/projects-manifest'
import type { SolusServer } from '../server'
import { projectsVisibleTo } from './setup-handlers'

export function registerProjectSetupHandlers(server: SolusServer, prepareCheckout: PrepareDispatchCheckout): void {
  server.register('projectSetUp', ([request], ctx) => setUpProject(projectSetUpRequestSchema.parse(request), {
    actor: ctx.actor,
    deviceId: ctx.deviceId,
    signal: ctx.abortSignal,
  }, {
    prepareCheckout,
    folderList: async () => projectsVisibleTo(ctx.principal, await listProjects()).map((project) => project.path),
  }))
}
