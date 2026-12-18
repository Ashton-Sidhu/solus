import { projectSetUpRequestSchema } from '@solus/contracts/shared-projects'
import { setUpProject } from '../../execution/projects/project-set-up'
import type { KeptFolders } from '../../execution/projects/kept-folders'
import type { PrepareDispatchCheckout } from '../../execution/sessions/dispatch-repository'
import { listFolders } from '../../project-config/projects-manifest'
import type { SolusServer } from '../server'
import { projectsVisibleTo } from './setup-handlers'

export function registerProjectSetupHandlers(server: SolusServer, prepareCheckout: PrepareDispatchCheckout, keptFolders: KeptFolders): void {
  server.register('projectSetUp', ([request], ctx) => setUpProject(projectSetUpRequestSchema.parse(request), {
    actor: ctx.actor,
    deviceId: ctx.deviceId,
    signal: ctx.abortSignal,
  }, {
    prepareCheckout,
    keptFolders,
    folderList: async () => projectsVisibleTo(ctx.principal, await listFolders()).map((project) => project.path),
  }))
}
